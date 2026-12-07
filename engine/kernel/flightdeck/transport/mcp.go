// SPDX-License-Identifier: MPL-2.0
package transport

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"io"
	"strconv"
	"sync"
	"sync/atomic"
	"time"

	"github.com/opentofu/opentofu/flightdeck/control"
)

const modernVersion = "2026-07-28"
const legacyVersion = "2025-11-25"

type rpcRequest struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id,omitempty"`
	Method  string          `json:"method"`
	Params  json.RawMessage `json:"params,omitempty"`
}
type rpcError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
	Data    any    `json:"data,omitempty"`
}
type rpcResponse struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id"`
	Result  any             `json:"result,omitempty"`
	Error   *rpcError       `json:"error,omitempty"`
}
type mcpServer struct {
	c              *control.Controller
	allowClearance bool
	legacy         atomic.Bool
}

func schema(properties map[string]any, required ...string) map[string]any {
	s := map[string]any{"type": "object", "properties": properties, "additionalProperties": false}
	if len(required) > 0 {
		s["required"] = required
	}
	return s
}
func stringField() map[string]any { return map[string]any{"type": "string"} }
func (s *mcpServer) tools() []map[string]any {
	var tools []map[string]any
	add := func(name, description string, input map[string]any, readOnly, destructive bool) {
		tools = append(tools, map[string]any{"name": name, "description": description, "inputSchema": input, "annotations": map[string]any{"readOnlyHint": readOnly, "destructiveHint": destructive, "openWorldHint": false}})
	}
	empty := schema(map[string]any{})
	add("flightdeck.status", "Read native engine identity, capability limits and recovery hold.", empty, true, false)
	add("flightdeck.plans", "List saved native plans in this local engine home.", empty, true, false)
	add("flightdeck.inspect", "Read safe resource action summaries of a saved plan.", schema(map[string]any{"plan_id": stringField()}, "plan_id"), true, false)
	add("flightdeck.plan", "Create a sealed native HCL plan. Only builtin terraform_data is supported; this grants no clearance.", schema(map[string]any{"configuration_dir": stringField(), "mode": map[string]any{"type": "string", "enum": []string{"normal", "destroy", "refresh-only"}}, "variables": map[string]any{"type": "object"}}, "configuration_dir"), false, false)
	add("flightdeck.apply", "Consume an existing exact-plan clearance and apply its sealed configuration. State-only native support; no external cloud providers.", schema(map[string]any{"plan_id": stringField(), "clearance_id": stringField()}, "plan_id", "clearance_id"), false, true)
	add("flightdeck.state", "Read state lineage, serial, generation and digest without state values.", empty, true, false)
	add("flightdeck.events", "Read up to 1000 ordered native events after a sequence cursor. On cursor_expired reload plans/state and restart after zero.", schema(map[string]any{"after": map[string]any{"type": "integer", "minimum": 0}}), true, false)
	add("flightdeck.recover", "Commit the latest durable checkpoint from an interrupted builtin-only run, then require a fresh plan and clearance. This is not cloud rollback.", schema(map[string]any{"reason": stringField()}, "reason"), false, true)
	if s.allowClearance {
		add("flightdeck.clearance", "Grant 15-minute local operator clearance for the exact saved plan/state/build. Available only when the operator launched MCP with --allow-clearance.", schema(map[string]any{"plan_id": stringField(), "reason": stringField()}, "plan_id", "reason"), false, false)
	}
	return tools
}

func strict(raw json.RawMessage, value any) error {
	if len(raw) == 0 {
		raw = json.RawMessage("{}")
	}
	if bytes.Equal(bytes.TrimSpace(raw), []byte("null")) {
		return io.ErrUnexpectedEOF
	}
	d := json.NewDecoder(bytes.NewReader(raw))
	d.DisallowUnknownFields()
	if err := d.Decode(value); err != nil {
		return err
	}
	if err := d.Decode(new(any)); err != io.EOF {
		return io.ErrUnexpectedEOF
	}
	return nil
}

func (s *mcpServer) call(ctx context.Context, name string, raw json.RawMessage) (any, error) {
	bad := &control.Error{Code: "invalid_arguments", Message: "Arguments must match this tool's schema."}
	switch name {
	case "flightdeck.status", "flightdeck.plans", "flightdeck.state":
		if err := strict(raw, &struct{}{}); err != nil {
			return nil, bad
		}
		switch name {
		case "flightdeck.status":
			return s.c.Status(), nil
		case "flightdeck.plans":
			return s.c.Plans()
		default:
			return s.c.State()
		}
	case "flightdeck.inspect":
		var a struct {
			ID string `json:"plan_id"`
		}
		if err := strict(raw, &a); err != nil {
			return nil, bad
		}
		return s.c.Inspect(a.ID)
	case "flightdeck.plan":
		var a control.PlanRequest
		if err := strict(raw, &a); err != nil {
			return nil, bad
		}
		return s.c.Plan(ctx, a)
	case "flightdeck.apply":
		var a struct {
			ID        string `json:"plan_id"`
			Clearance string `json:"clearance_id"`
		}
		if err := strict(raw, &a); err != nil {
			return nil, bad
		}
		return s.c.Apply(ctx, a.ID, a.Clearance)
	case "flightdeck.events":
		var a struct {
			After uint64 `json:"after"`
		}
		if err := strict(raw, &a); err != nil {
			return nil, bad
		}
		return s.c.Events(a.After)
	case "flightdeck.recover":
		var a struct {
			Reason string `json:"reason"`
		}
		if err := strict(raw, &a); err != nil {
			return nil, bad
		}
		return s.c.Recover(a.Reason)
	case "flightdeck.clearance":
		if !s.allowClearance {
			return nil, &control.Error{Code: "clearance_forbidden", Message: "This MCP process cannot grant clearance; use the operator console or CLI."}
		}
		var a struct {
			ID     string `json:"plan_id"`
			Reason string `json:"reason"`
		}
		if err := strict(raw, &a); err != nil {
			return nil, bad
		}
		return s.c.Clear(a.ID, a.Reason, 15*time.Minute)
	default:
		return nil, &control.Error{Code: "unknown_tool", Message: "Unknown tool."}
	}
}

func canonicalID(id json.RawMessage) (string, bool) {
	if len(id) == 0 || string(id) == "null" {
		return "", false
	}
	if id[0] == '"' {
		var text string
		if json.Unmarshal(id, &text) != nil {
			return "", false
		}
		return "string:" + text, true
	}
	number, err := strconv.ParseInt(string(id), 10, 64)
	return "integer:" + strconv.FormatInt(number, 10), err == nil
}
func validRPCID(id json.RawMessage) bool { _, ok := canonicalID(id); return ok }

func (s *mcpServer) handle(ctx context.Context, r rpcRequest) rpcResponse {
	reply := rpcResponse{JSONRPC: "2.0", ID: r.ID}
	fail := func(code int, message string, data any) rpcResponse {
		reply.Error = &rpcError{Code: code, Message: message, Data: data}
		return reply
	}
	if !validRPCID(r.ID) {
		reply.ID = json.RawMessage("null")
		return fail(-32600, "Invalid request ID", nil)
	}
	if r.JSONRPC != "2.0" || r.Method == "" {
		return fail(-32600, "Invalid request", nil)
	}
	var params map[string]json.RawMessage
	if len(r.Params) != 0 {
		if err := json.Unmarshal(r.Params, &params); err != nil || params == nil {
			return fail(-32602, "Invalid params", nil)
		}
	}
	var meta map[string]json.RawMessage
	if raw, ok := params["_meta"]; ok {
		if err := json.Unmarshal(raw, &meta); err != nil || meta == nil {
			return fail(-32602, "Invalid metadata", nil)
		}
	}
	var version string
	if raw, ok := meta["io.modelcontextprotocol/protocolVersion"]; ok {
		if err := json.Unmarshal(raw, &version); err != nil {
			return fail(-32602, "Invalid protocol version", nil)
		}
	}
	if r.Method == "initialize" && version == "" {
		var requested string
		_ = json.Unmarshal(params["protocolVersion"], &requested)
		if requested == "" {
			return fail(-32602, "protocolVersion is required", nil)
		}
		s.legacy.Store(true)
		reply.Result = map[string]any{"protocolVersion": legacyVersion, "capabilities": map[string]any{"tools": map[string]any{}}, "serverInfo": map[string]any{"name": "flightdeck-engine", "version": s.c.Identity().Version}, "instructions": "Local native state-only engine. External providers are denied. Clearance must come from the operator unless explicitly enabled for this process."}
		return reply
	}
	modern := version != "" || r.Method == "server/discover" || !s.legacy.Load()
	if modern {
		if version == "" {
			return fail(-32602, "Required per-request protocol metadata is missing", nil)
		}
		if version != modernVersion {
			return fail(-32022, "Unsupported protocol version", map[string]any{"supported": []string{modernVersion}, "requested": version})
		}
		var capabilities map[string]any
		if err := json.Unmarshal(meta["io.modelcontextprotocol/clientCapabilities"], &capabilities); err != nil || capabilities == nil {
			return fail(-32602, "clientCapabilities must be included on every modern request", nil)
		}
	}
	result := map[string]any{}
	switch r.Method {
	case "server/discover":
		result["supportedVersions"] = []string{modernVersion, legacyVersion}
		result["capabilities"] = map[string]any{"tools": map[string]any{}}
		result["instructions"] = "Local native state-only engine; external providers denied. Use explicit plan, clearance and apply. No task/subscription extension is advertised; read flightdeck.events by cursor."
	case "ping":
	case "tools/list":
		if raw := params["cursor"]; len(raw) > 0 && string(raw) != `""` {
			return fail(-32602, "Unknown pagination cursor", nil)
		}
		result["tools"] = s.tools()
	case "tools/call":
		var name string
		if err := json.Unmarshal(params["name"], &name); err != nil || name == "" {
			return fail(-32602, "Tool name is required", nil)
		}
		value, err := s.call(ctx, name, params["arguments"])
		isError := err != nil
		if err != nil {
			e := control.PublicError(err)
			if e.Code == "invalid_arguments" || e.Code == "unknown_tool" {
				return fail(-32602, e.Message, nil)
			}
			value = map[string]any{"error": e}
		}
		if plan, ok := value.(control.Plan); ok && (plan.Status == "blocked" || plan.Status == "failed" || plan.Status == "recovery_required") {
			isError = true
		}
		// Legacy structuredContent is an object; the common envelope also works
		// for modern arbitrary JSON results.
		envelope := map[string]any{"data": value}
		text, _ := json.Marshal(envelope)
		result["content"] = []map[string]any{{"type": "text", "text": string(text)}}
		result["structuredContent"] = envelope
		result["isError"] = isError
	default:
		return fail(-32601, "Method not found", nil)
	}
	if modern {
		result["resultType"] = "complete"
		result["_meta"] = map[string]any{"io.modelcontextprotocol/serverInfo": map[string]any{"name": "flightdeck-engine", "version": s.c.Identity().Version}}
	}
	reply.Result = result
	return reply
}

// ServeMCP supports modern per-request metadata and a legacy initialize
// handshake over stdio. Cancellation is read concurrently, suppresses the
// cancelled response, and waits for native state checkpointing before shutdown.
func ServeMCP(ctx context.Context, c *control.Controller, in io.Reader, out io.Writer, allowClearance bool) error {
	s := &mcpServer{c: c, allowClearance: allowClearance}
	return serveMCP(ctx, s.handle, in, out)
}

// The transport accepts an internal request handler so its cancellation and
// backpressure rules can be tested without a timing-dependent provider job.
// Production always uses the guarded mcpServer.handle above.
func serveMCP(ctx context.Context, handle func(context.Context, rpcRequest) rpcResponse, in io.Reader, out io.Writer) error {
	ctx, stop := context.WithCancel(ctx)
	defer stop()
	var writeMu, activeMu sync.Mutex
	encoder := json.NewEncoder(out)
	write := func(v rpcResponse) {
		writeMu.Lock()
		defer writeMu.Unlock()
		if encoder.Encode(v) != nil {
			stop()
		}
	}
	type activeRequest struct {
		cancel            context.CancelFunc
		responseCommitted bool
	}
	active := map[string]*activeRequest{}
	var workers sync.WaitGroup
	defer func() {
		activeMu.Lock()
		for _, request := range active {
			request.cancel()
		}
		activeMu.Unlock()
		workers.Wait()
	}()
	type frame struct {
		line []byte
		err  error
	}
	lines := make(chan frame, 1)
	go func() {
		defer close(lines)
		scanner := bufio.NewScanner(in)
		scanner.Buffer(make([]byte, 4096), 1<<20)
		for scanner.Scan() {
			line := append([]byte(nil), scanner.Bytes()...)
			select {
			case lines <- frame{line: line}:
			case <-ctx.Done():
				return
			}
		}
		if err := scanner.Err(); err != nil {
			select {
			case lines <- frame{err: err}:
			case <-ctx.Done():
			}
		}
	}()
	for {
		select {
		case <-ctx.Done():
			return nil
		case input, ok := <-lines:
			if !ok {
				return nil
			}
			if input.err != nil {
				write(rpcResponse{JSONRPC: "2.0", Error: &rpcError{Code: -32600, Message: "Input frame exceeded its bound or could not be read"}})
				return &control.Error{Code: "mcp_input_error", Message: "MCP input was unreadable or exceeded 1 MiB."}
			}
			var request rpcRequest
			if !json.Valid(input.line) {
				write(rpcResponse{JSONRPC: "2.0", Error: &rpcError{Code: -32700, Message: "Parse error"}})
				continue
			}
			if err := json.Unmarshal(input.line, &request); err != nil || request.JSONRPC != "2.0" || request.Method == "" {
				id := request.ID
				if !validRPCID(id) {
					id = json.RawMessage("null")
				}
				write(rpcResponse{JSONRPC: "2.0", ID: id, Error: &rpcError{Code: -32600, Message: "Invalid request"}})
				continue
			}
			if len(request.ID) == 0 {
				if request.Method == "notifications/cancelled" {
					var p struct {
						RequestID json.RawMessage `json:"requestId"`
					}
					if json.Unmarshal(request.Params, &p) == nil {
						activeMu.Lock()
						if key, ok := canonicalID(p.RequestID); ok {
							if request := active[key]; request != nil && !request.responseCommitted {
								request.cancel()
							}
						}
						activeMu.Unlock()
					}
				}
				continue
			}
			if request.Method == "initialize" {
				write(handle(ctx, request))
				continue
			}
			key, valid := canonicalID(request.ID)
			if !valid {
				write(handle(ctx, request))
				continue
			}
			activeMu.Lock()
			if _, duplicate := active[key]; duplicate || len(active) >= 16 {
				activeMu.Unlock()
				write(rpcResponse{JSONRPC: "2.0", ID: request.ID, Error: &rpcError{Code: -32600, Message: "Duplicate request ID or concurrent request limit reached"}})
				continue
			}
			requestCtx, cancel := context.WithCancel(ctx)
			active[key] = &activeRequest{cancel: cancel}
			activeMu.Unlock()
			workers.Add(1)
			go func(r rpcRequest, key string, requestCtx context.Context, cancel context.CancelFunc) {
				defer workers.Done()
				defer cancel()
				response := handle(requestCtx, r)
				activeMu.Lock()
				// Commit the result before publication. A later cancellation is
				// too late for this finished request, but it must still reach
				// other requests even if stdout is blocked. Keep this entry until
				// publication finishes so a duplicate ID cannot be admitted.
				publish := requestCtx.Err() == nil
				active[key].responseCommitted = publish
				activeMu.Unlock()
				if publish {
					write(response)
				}
				activeMu.Lock()
				delete(active, key)
				activeMu.Unlock()
			}(request, key, requestCtx, cancel)
		}
	}
}
