// SPDX-License-Identifier: MPL-2.0
package transport

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/opentofu/opentofu/flightdeck/control"
)

func controller(t *testing.T) *control.Controller {
	t.Helper()
	c, err := control.New(filepath.Join(t.TempDir(), "home"), control.Identity{Version: "test", UpstreamCommit: "pinned", SourceManifestSHA256: "test-build"})
	if err != nil {
		t.Fatal(err)
	}
	return c
}

func TestHTTPRejectsMissingBearerForeignOriginAndHost(t *testing.T) {
	c := controller(t)
	handler := HTTPHandler(c, "operator-token", "127.0.0.1:8788", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { _, _ = w.Write([]byte("static shell")) }))
	for _, test := range []struct {
		name, host, token, origin string
		want                      int
	}{
		{"missing bearer", "127.0.0.1:8788", "", "", 401},
		{"wrong bearer", "127.0.0.1:8788", "wrong", "", 401},
		{"foreign origin", "127.0.0.1:8788", "operator-token", "https://untrusted.example", 403},
		{"foreign host", "untrusted.example", "operator-token", "", 403},
		{"authorized", "127.0.0.1:8788", "operator-token", "http://127.0.0.1:8788", 200},
	} {
		t.Run(test.name, func(t *testing.T) {
			r := httptest.NewRequest("GET", "http://127.0.0.1:8788/api/status", nil)
			r.Host = test.host
			if test.token != "" {
				r.Header.Set("Authorization", "Bearer "+test.token)
			}
			if test.origin != "" {
				r.Header.Set("Origin", test.origin)
			}
			w := httptest.NewRecorder()
			handler.ServeHTTP(w, r)
			if w.Code != test.want {
				t.Fatalf("%d: %s", w.Code, w.Body.String())
			}
			if w.Header().Get("Cache-Control") != "no-store" || !strings.Contains(w.Header().Get("Content-Security-Policy"), "frame-ancestors 'none'") {
				t.Fatal("security headers missing")
			}
		})
	}
}

func TestHTTPAndMCPEnforceSameExactClearance(t *testing.T) {
	c := controller(t)
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "main.tf"), []byte("resource \"terraform_data\" \"service\" { input = \"secret\" }\n"), 0600); err != nil {
		t.Fatal(err)
	}
	p, err := c.Plan(context.Background(), control.PlanRequest{ConfigurationDir: dir})
	if err != nil || !p.CanApply {
		t.Fatalf("plan: %+v %v", p, err)
	}
	handler := HTTPHandler(c, "operator-token", "127.0.0.1:8788", http.NotFoundHandler())
	body := bytes.NewBufferString(`{"clearance_id":"wrong"}`)
	r := httptest.NewRequest("POST", "http://127.0.0.1:8788/api/plans/"+p.ID+"/apply", body)
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("Authorization", "Bearer operator-token")
	w := httptest.NewRecorder()
	handler.ServeHTTP(w, r)
	if w.Code != 409 || !strings.Contains(w.Body.String(), "clearance_invalid") {
		t.Fatal(w.Body.String())
	}
	s := &mcpServer{c: c}
	args, _ := json.Marshal(map[string]any{"plan_id": p.ID, "clearance_id": "wrong"})
	_, err = s.call(context.Background(), "flightdeck.apply", args)
	if control.PublicError(err).Code != "clearance_invalid" {
		t.Fatalf("MCP bypassed same authority: %v", err)
	}
	_, err = s.call(context.Background(), "flightdeck.clearance", json.RawMessage("{}"))
	if control.PublicError(err).Code != "clearance_forbidden" {
		t.Fatal("agent granted its own clearance without process permission")
	}
	h, err := c.State()
	if err != nil || h.Generation != 0 {
		t.Fatal("denied transport call changed state")
	}
}

func modernRequest(method string, params map[string]any) rpcRequest {
	params["_meta"] = map[string]any{"io.modelcontextprotocol/protocolVersion": modernVersion, "io.modelcontextprotocol/clientCapabilities": map[string]any{}}
	raw, _ := json.Marshal(params)
	return rpcRequest{JSONRPC: "2.0", ID: json.RawMessage("1"), Method: method, Params: raw}
}

func TestMCPModernMetadataDiscoveryAndUnavailableExtensions(t *testing.T) {
	s := &mcpServer{c: controller(t)}
	reply := s.handle(context.Background(), modernRequest("server/discover", map[string]any{}))
	if reply.Error != nil {
		t.Fatal(reply.Error)
	}
	result := reply.Result.(map[string]any)
	if result["resultType"] != "complete" {
		t.Fatal("missing modern result discriminator")
	}
	if _, ok := result["capabilities"].(map[string]any)["extensions"]; ok {
		t.Fatal("unimplemented extension advertised")
	}
	invalid := rpcRequest{JSONRPC: "2.0", ID: json.RawMessage("2"), Method: "tools/list", Params: json.RawMessage("{}")}
	if got := s.handle(context.Background(), invalid); got.Error == nil || got.Error.Code != -32602 {
		t.Fatal("missing modern metadata accepted")
	}
	wrong := modernRequest("tools/list", map[string]any{})
	wrong.Params = bytes.ReplaceAll(wrong.Params, []byte(modernVersion), []byte("1900-01-01"))
	if got := s.handle(context.Background(), wrong); got.Error == nil || got.Error.Code != -32022 {
		t.Fatal("unknown version accepted")
	}
	extension := modernRequest("tasks/get", map[string]any{})
	if got := s.handle(context.Background(), extension); got.Error == nil || got.Error.Code != -32601 {
		t.Fatal("unsupported task API accepted")
	}
}

func TestMCPLegacyHandshakeStrictArgumentsAndModernStatelessness(t *testing.T) {
	s := &mcpServer{c: controller(t)}
	initialize := rpcRequest{JSONRPC: "2.0", ID: json.RawMessage("1"), Method: "initialize", Params: json.RawMessage(`{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"test","version":"1"}}`)}
	if got := s.handle(context.Background(), initialize); got.Error != nil {
		t.Fatal(got.Error)
	}
	list := rpcRequest{JSONRPC: "2.0", ID: json.RawMessage("2"), Method: "tools/list", Params: json.RawMessage("{}")}
	if got := s.handle(context.Background(), list); got.Error != nil {
		t.Fatal(got.Error)
	}
	// Presence of modern metadata switches this request to modern rules even
	// after a legacy handshake; no capabilities can be inherited from it.
	modern := modernRequest("tools/list", map[string]any{})
	modern.Params = bytes.ReplaceAll(modern.Params, []byte(`"io.modelcontextprotocol/clientCapabilities":{},`), nil)
	if got := s.handle(context.Background(), modern); got.Error == nil || got.Error.Code != -32602 {
		t.Fatal("modern request inherited legacy capabilities")
	}
	_, err := s.call(context.Background(), "flightdeck.state", json.RawMessage(`{"ignored_admin":true}`))
	if control.PublicError(err).Code != "invalid_arguments" {
		t.Fatal("unknown tool argument accepted")
	}
}

func TestMCPStdioHasOnlyJSONRPCAndHandlesParseErrors(t *testing.T) {
	c := controller(t)
	request := modernRequest("tools/list", map[string]any{})
	line, _ := json.Marshal(request)
	input, writer := io.Pipe()
	reader, output := io.Pipe()
	done := make(chan error, 1)
	go func() { done <- ServeMCP(context.Background(), c, input, output, false); _ = output.Close() }()
	if _, err := writer.Write([]byte("malformed\n" + string(line) + "\n")); err != nil {
		t.Fatal(err)
	}
	decoder := json.NewDecoder(reader)
	var parseError, tools map[string]any
	if decoder.Decode(&parseError) != nil || decoder.Decode(&tools) != nil {
		t.Fatal("missing protocol responses")
	}
	if parseError["jsonrpc"] != "2.0" || tools["jsonrpc"] != "2.0" {
		t.Fatal("non-protocol output")
	}
	if id, present := parseError["id"]; !present || id != nil {
		t.Fatal("parse error must have id:null")
	}
	b, _ := json.Marshal(tools)
	if bytes.Contains(b, []byte("flightdeck.clearance")) {
		t.Fatal("clearance advertised without local process grant")
	}
	_ = writer.Close()
	if err := <-done; err != nil {
		t.Fatal(err)
	}
}

func TestMCPRequestIDsUseDecodedIdentity(t *testing.T) {
	a, ok := canonicalID(json.RawMessage(`"\u0061"`))
	b, ok2 := canonicalID(json.RawMessage(`"a"`))
	if !ok || !ok2 || a != b {
		t.Fatal("escaped request ID could evade cancellation or duplicate detection")
	}
	integer, _ := canonicalID(json.RawMessage(`1`))
	text, _ := canonicalID(json.RawMessage(`"1"`))
	if integer == text {
		t.Fatal("string and integer IDs were conflated")
	}
	s := &mcpServer{c: controller(t)}
	r := modernRequest("tools/list", map[string]any{})
	r.ID = json.RawMessage(`{"invalid":true}`)
	got := s.handle(context.Background(), r)
	if got.Error == nil || string(got.ID) != "null" {
		t.Fatal("invalid request ID was reflected")
	}
}

func TestMCPRejectsOversizedFrames(t *testing.T) {
	var output bytes.Buffer
	err := ServeMCP(context.Background(), controller(t), strings.NewReader(strings.Repeat("x", (1<<20)+1)), &output, false)
	if control.PublicError(err).Code != "mcp_input_error" {
		t.Fatal("oversized input was treated as successful EOF")
	}
	var response rpcResponse
	if json.Unmarshal(output.Bytes(), &response) != nil || response.Error == nil {
		t.Fatal("missing protocol input error")
	}
}

func TestMCPMalformedEnvelopesAreNotSilentlyTreatedAsNotifications(t *testing.T) {
	input := strings.Join([]string{
		"null", "{}", `{"jsonrpc":"2.0"}`, "[]", "true",
		`{"jsonrpc":"1.0","method":"notifications/cancelled"}`,
		`{"jsonrpc":"2.0","method":"notifications/unknown","params":{}}`,
	}, "\n") + "\n"
	var output bytes.Buffer
	handle := func(context.Context, rpcRequest) rpcResponse {
		t.Fatal("malformed envelopes and unknown notifications must not call the handler")
		return rpcResponse{}
	}
	if err := serveMCP(context.Background(), handle, strings.NewReader(input), &output); err != nil {
		t.Fatal(err)
	}
	decoder := json.NewDecoder(&output)
	for i := 0; i < 6; i++ {
		var reply rpcResponse
		if err := decoder.Decode(&reply); err != nil || reply.Error == nil || reply.Error.Code != -32600 || string(reply.ID) != "null" {
			t.Fatalf("invalid envelope %d did not return a valid Invalid request response: %+v %v", i, reply, err)
		}
	}
	if err := decoder.Decode(new(any)); err != io.EOF {
		t.Fatal("valid unknown notification produced a response")
	}
}

type blockedMCPWriter struct {
	started chan struct{}
	release chan struct{}
	once    sync.Once
	bytes.Buffer
}

func (w *blockedMCPWriter) Write(b []byte) (int, error) {
	w.once.Do(func() {
		close(w.started)
		<-w.release
	})
	return w.Buffer.Write(b)
}

func TestMCPCancellationReachesOtherRequestsWhileOutputIsBlocked(t *testing.T) {
	input, sender := io.Pipe()
	output := &blockedMCPWriter{started: make(chan struct{}), release: make(chan struct{})}
	waitingStarted := make(chan struct{})
	waitingCancelled := make(chan struct{})
	committedContext := make(chan context.Context, 1)
	handle := func(ctx context.Context, r rpcRequest) rpcResponse {
		key, _ := canonicalID(r.ID)
		if key == "string:waiting" {
			close(waitingStarted)
			<-ctx.Done()
			close(waitingCancelled)
		} else {
			committedContext <- ctx
		}
		return rpcResponse{JSONRPC: "2.0", ID: r.ID, Result: map[string]any{"resultType": "complete"}}
	}
	done := make(chan error, 1)
	go func() { done <- serveMCP(context.Background(), handle, input, output) }()
	var releaseOnce sync.Once
	release := func() { releaseOnce.Do(func() { close(output.release) }) }
	t.Cleanup(func() {
		release()
		_ = sender.Close()
		_ = input.Close()
	})
	send := func(line string) {
		t.Helper()
		if _, err := io.WriteString(sender, line+"\n"); err != nil {
			t.Fatal(err)
		}
	}
	wait := func(signal <-chan struct{}, description string) {
		t.Helper()
		select {
		case <-signal:
		case <-time.After(2 * time.Second):
			t.Fatal(description)
		}
	}
	send(`{"jsonrpc":"2.0","id":"\u0077aiting","method":"test/suspend"}`)
	wait(waitingStarted, "waiting request was not started")
	send(`{"jsonrpc":"2.0","id":"\u0062locked","method":"test/complete"}`)
	wait(output.started, "response did not reach the blocked writer")
	finished := <-committedContext
	// This result was committed already, so late cancellation does not discard
	// it. The next notification must still cancel another active request.
	send(`{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":"blocked"}}`)
	send(`{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":"waiting"}}`)
	wait(waitingCancelled, "blocked stdout prevented cancellation of another request")
	if finished.Err() != nil {
		t.Fatal("late cancellation invalidated an already committed response")
	}
	release()
	_ = sender.Close()
	select {
	case err := <-done:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("transport did not finish after input closed and output resumed")
	}
	var reply rpcResponse
	decoder := json.NewDecoder(&output.Buffer)
	if err := decoder.Decode(&reply); err != nil || reply.Error != nil {
		t.Fatalf("committed response was not published: %+v %v", reply, err)
	}
	if key, _ := canonicalID(reply.ID); key != "string:blocked" {
		t.Fatal("cancelled waiting request published a response")
	}
	if err := decoder.Decode(new(any)); err != io.EOF {
		t.Fatal("a cancelled request produced an extra response")
	}
}
