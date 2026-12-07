// SPDX-License-Identifier: MPL-2.0
package transport

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/opentofu/opentofu/flightdeck/control"
)

func controller(t *testing.T) *control.Controller {
	t.Helper()
	c, err := control.New(filepath.Join(t.TempDir(), "home"), control.Identity{Version:"test", UpstreamCommit:"pinned", SourceManifestSHA256:"test-build"})
	if err != nil { t.Fatal(err) }
	return c
}

func TestHTTPRejectsMissingBearerForeignOriginAndHost(t *testing.T) {
	c := controller(t)
	handler := HTTPHandler(c, "operator-token", "127.0.0.1:8788", http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { _, _ = w.Write([]byte("static shell")) }))
	for _, test := range []struct { name, host, token, origin string; want int }{
		{"missing bearer", "127.0.0.1:8788", "", "", 401},
		{"wrong bearer", "127.0.0.1:8788", "wrong", "", 401},
		{"foreign origin", "127.0.0.1:8788", "operator-token", "https://untrusted.example", 403},
		{"foreign host", "untrusted.example", "operator-token", "", 403},
		{"authorized", "127.0.0.1:8788", "operator-token", "http://127.0.0.1:8788", 200},
	} {
		t.Run(test.name, func(t *testing.T) {
			r := httptest.NewRequest("GET", "http://127.0.0.1:8788/api/status", nil)
			r.Host = test.host
			if test.token != "" { r.Header.Set("Authorization", "Bearer "+test.token) }
			if test.origin != "" { r.Header.Set("Origin", test.origin) }
			w := httptest.NewRecorder()
			handler.ServeHTTP(w, r)
			if w.Code != test.want { t.Fatalf("%d: %s", w.Code, w.Body.String()) }
			if w.Header().Get("Cache-Control") != "no-store" || !strings.Contains(w.Header().Get("Content-Security-Policy"), "frame-ancestors 'none'") { t.Fatal("security headers missing") }
		})
	}
}

func TestHTTPAndMCPEnforceSameExactClearance(t *testing.T) {
	c := controller(t)
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir,"main.tf"), []byte("resource \"terraform_data\" \"service\" { input = \"secret\" }\n"), 0600); err != nil { t.Fatal(err) }
	p, err := c.Plan(context.Background(), control.PlanRequest{ConfigurationDir:dir})
	if err != nil || !p.CanApply { t.Fatalf("plan: %+v %v",p,err) }
	handler := HTTPHandler(c, "operator-token", "127.0.0.1:8788", http.NotFoundHandler())
	body := bytes.NewBufferString(`{"clearance_id":"wrong"}`)
	r := httptest.NewRequest("POST", "http://127.0.0.1:8788/api/plans/"+p.ID+"/apply", body)
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("Authorization", "Bearer operator-token")
	w := httptest.NewRecorder()
	handler.ServeHTTP(w,r)
	if w.Code != 409 || !strings.Contains(w.Body.String(),"clearance_invalid") { t.Fatal(w.Body.String()) }
	s := &mcpServer{c:c}
	args, _ := json.Marshal(map[string]any{"plan_id":p.ID, "clearance_id":"wrong"})
	_, err = s.call(context.Background(),"flightdeck.apply",args)
	if control.PublicError(err).Code != "clearance_invalid" { t.Fatalf("MCP bypassed same authority: %v",err) }
	_, err = s.call(context.Background(),"flightdeck.clearance",json.RawMessage("{}"))
	if control.PublicError(err).Code != "clearance_forbidden" { t.Fatal("agent granted its own clearance without process permission") }
	h, err := c.State()
	if err != nil || h.Generation != 0 { t.Fatal("denied transport call changed state") }
}

func modernRequest(method string, params map[string]any) rpcRequest {
	params["_meta"] = map[string]any{"io.modelcontextprotocol/protocolVersion":modernVersion,"io.modelcontextprotocol/clientCapabilities":map[string]any{}}
	raw, _ := json.Marshal(params)
	return rpcRequest{JSONRPC:"2.0",ID:json.RawMessage("1"),Method:method,Params:raw}
}

func TestMCPModernMetadataDiscoveryAndUnavailableExtensions(t *testing.T) {
	s := &mcpServer{c:controller(t)}
	reply := s.handle(context.Background(),modernRequest("server/discover",map[string]any{}))
	if reply.Error != nil { t.Fatal(reply.Error) }
	result := reply.Result.(map[string]any)
	if result["resultType"] != "complete" { t.Fatal("missing modern result discriminator") }
	if _, ok := result["capabilities"].(map[string]any)["extensions"]; ok { t.Fatal("unimplemented extension advertised") }
	invalid := rpcRequest{JSONRPC:"2.0",ID:json.RawMessage("2"),Method:"tools/list",Params:json.RawMessage("{}")}
	if got := s.handle(context.Background(),invalid); got.Error == nil || got.Error.Code != -32602 { t.Fatal("missing modern metadata accepted") }
	wrong := modernRequest("tools/list",map[string]any{})
	wrong.Params = bytes.ReplaceAll(wrong.Params,[]byte(modernVersion),[]byte("1900-01-01"))
	if got := s.handle(context.Background(),wrong); got.Error == nil || got.Error.Code != -32022 { t.Fatal("unknown version accepted") }
	extension := modernRequest("tasks/get",map[string]any{})
	if got := s.handle(context.Background(),extension); got.Error == nil || got.Error.Code != -32601 { t.Fatal("unsupported task API accepted") }
}

func TestMCPLegacyHandshakeStrictArgumentsAndModernStatelessness(t *testing.T) {
	s := &mcpServer{c:controller(t)}
	initialize := rpcRequest{JSONRPC:"2.0",ID:json.RawMessage("1"),Method:"initialize",Params:json.RawMessage(`{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"test","version":"1"}}`)}
	if got := s.handle(context.Background(),initialize); got.Error != nil { t.Fatal(got.Error) }
	list := rpcRequest{JSONRPC:"2.0",ID:json.RawMessage("2"),Method:"tools/list",Params:json.RawMessage("{}")}
	if got := s.handle(context.Background(),list); got.Error != nil { t.Fatal(got.Error) }
	// Presence of modern metadata switches this request to modern rules even
	// after a legacy handshake; no capabilities can be inherited from it.
	modern := modernRequest("tools/list",map[string]any{})
	modern.Params = bytes.ReplaceAll(modern.Params,[]byte(`"io.modelcontextprotocol/clientCapabilities":{},`),nil)
	if got := s.handle(context.Background(),modern); got.Error == nil || got.Error.Code != -32602 { t.Fatal("modern request inherited legacy capabilities") }
	_, err := s.call(context.Background(),"flightdeck.state",json.RawMessage(`{"ignored_admin":true}`))
	if control.PublicError(err).Code != "invalid_arguments" { t.Fatal("unknown tool argument accepted") }
}

func TestMCPStdioHasOnlyJSONRPCAndHandlesParseErrors(t *testing.T) {
	c := controller(t)
	request := modernRequest("tools/list",map[string]any{})
	line,_ := json.Marshal(request)
	input := bytes.NewBufferString("malformed\n"+string(line)+"\n")
	var output bytes.Buffer
	if err := ServeMCP(context.Background(),c,input,&output,false); err != nil { t.Fatal(err) }
	lines := strings.Split(strings.TrimSpace(output.String()),"\n")
	if len(lines)!=2 { t.Fatalf("expected parse error and list: %q",output.String()) }
	for _, line := range lines {
		var message map[string]any
		if json.Unmarshal([]byte(line),&message)!=nil || message["jsonrpc"]!="2.0" { t.Fatal("non-protocol output") }
	}
	if strings.Contains(output.String(),"flightdeck.clearance") { t.Fatal("clearance advertised without local process grant") }
}
