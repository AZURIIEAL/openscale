package mcp

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func testServer() *Server {
	return &Server{
		Name:         "openscale",
		Version:      "test",
		Instructions: "Read-only access to OpenScale.",
		Tools: []Tool{
			{
				Name:        "echo",
				Description: "Echoes its text.",
				InputSchema: Object(map[string]Prop{"text": {Type: "string", Description: "What to echo."}}, "text"),
				Call: func(_ context.Context, args json.RawMessage) (any, error) {
					var in struct {
						Text string `json:"text"`
					}
					if err := json.Unmarshal(args, &in); err != nil {
						return nil, err
					}
					return map[string]string{"echo": in.Text}, nil
				},
			},
			{
				Name:        "broken",
				Description: "Always fails.",
				InputSchema: Object(nil),
				Call: func(context.Context, json.RawMessage) (any, error) {
					return nil, errors.New("no such project")
				},
			},
		},
	}
}

// post sends one JSON-RPC message and returns the HTTP status and the
// decoded body (nil when empty).
func post(t *testing.T, s *Server, body string, headers ...string) (int, map[string]any) {
	t.Helper()
	req := httptest.NewRequest("POST", "/api/mcp", strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json, text/event-stream")
	for i := 0; i+1 < len(headers); i += 2 {
		req.Header.Set(headers[i], headers[i+1])
	}
	rec := httptest.NewRecorder()
	s.ServeHTTP(rec, req)
	raw, _ := io.ReadAll(rec.Body)
	if len(raw) == 0 {
		return rec.Code, nil
	}
	if ct := rec.Header().Get("Content-Type"); !strings.HasPrefix(ct, "application/json") {
		t.Fatalf("Content-Type %q", ct)
	}
	var out map[string]any
	if err := json.Unmarshal(raw, &out); err != nil {
		t.Fatalf("body %s: %v", raw, err)
	}
	return rec.Code, out
}

func TestInitializeNegotiatesTheVersion(t *testing.T) {
	s := testServer()
	code, out := post(t, s, `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"c","version":"1"}}}`)
	if code != 200 || out["id"] != float64(1) || out["jsonrpc"] != "2.0" {
		t.Fatalf("%d %v", code, out)
	}
	res := out["result"].(map[string]any)
	if res["protocolVersion"] != "2025-03-26" {
		t.Errorf("a supported version is echoed, got %v", res["protocolVersion"])
	}
	if _, ok := res["capabilities"].(map[string]any)["tools"]; !ok {
		t.Errorf("tools capability missing: %v", res["capabilities"])
	}
	if res["serverInfo"].(map[string]any)["name"] != "openscale" || res["instructions"] == "" {
		t.Errorf("serverInfo/instructions: %v", res)
	}

	_, out = post(t, s, `{"jsonrpc":"2.0","id":"a","method":"initialize","params":{"protocolVersion":"1999-01-01"}}`)
	if v := out["result"].(map[string]any)["protocolVersion"]; v != LatestVersion {
		t.Errorf("an unknown version gets the latest, got %v", v)
	}
	if out["id"] != "a" {
		t.Errorf("string ids are kept: %v", out["id"])
	}
}

func TestNotificationsAndPings(t *testing.T) {
	s := testServer()
	if code, out := post(t, s, `{"jsonrpc":"2.0","method":"notifications/initialized"}`); code != http.StatusAccepted || out != nil {
		t.Errorf("notification: %d %v", code, out)
	}
	if code, out := post(t, s, `{"jsonrpc":"2.0","id":7,"result":{}}`); code != http.StatusAccepted || out != nil {
		t.Errorf("client response: %d %v", code, out)
	}
	if _, out := post(t, s, `{"jsonrpc":"2.0","id":2,"method":"ping"}`); out["result"] == nil {
		t.Errorf("ping: %v", out)
	}
}

func TestToolsListAndCall(t *testing.T) {
	s := testServer()
	_, out := post(t, s, `{"jsonrpc":"2.0","id":1,"method":"tools/list"}`)
	tools := out["result"].(map[string]any)["tools"].([]any)
	if len(tools) != 2 {
		t.Fatalf("tools: %v", tools)
	}
	echo := tools[0].(map[string]any)
	schema := echo["inputSchema"].(map[string]any)
	if echo["name"] != "echo" || schema["type"] != "object" || schema["required"].([]any)[0] != "text" {
		t.Errorf("echo listed as %v", echo)
	}
	if ann, _ := echo["annotations"].(map[string]any); ann["readOnlyHint"] != true {
		t.Errorf("tools are marked read-only: %v", echo["annotations"])
	}

	_, out = post(t, s, `{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"echo","arguments":{"text":"hi"}}}`)
	res := out["result"].(map[string]any)
	content := res["content"].([]any)[0].(map[string]any)
	if content["type"] != "text" || !strings.Contains(content["text"].(string), `"echo":"hi"`) || res["isError"] == true {
		t.Errorf("echo result: %v", res)
	}
	if sc, _ := res["structuredContent"].(map[string]any); sc["echo"] != "hi" {
		t.Errorf("structuredContent: %v", res["structuredContent"])
	}

	// A tool's own failure is a result the model can read, not a protocol error.
	_, out = post(t, s, `{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"broken","arguments":{}}}`)
	res = out["result"].(map[string]any)
	if res["isError"] != true || !strings.Contains(res["content"].([]any)[0].(map[string]any)["text"].(string), "no such project") {
		t.Errorf("broken result: %v", res)
	}

	_, out = post(t, s, `{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"nope"}}`)
	if e, _ := out["error"].(map[string]any); e["code"] != float64(-32602) {
		t.Errorf("unknown tool: %v", out)
	}
}

func TestProtocolErrors(t *testing.T) {
	s := testServer()
	if code, out := post(t, s, `{not json`); code != http.StatusBadRequest || out["error"].(map[string]any)["code"] != float64(-32700) {
		t.Errorf("parse error: %d %v", code, out)
	}
	if _, out := post(t, s, `{"jsonrpc":"2.0","id":1,"method":"resources/list"}`); out["error"].(map[string]any)["code"] != float64(-32601) {
		t.Errorf("unknown method: %v", out)
	}
	if code, _ := post(t, s, `[{"jsonrpc":"2.0","id":1,"method":"ping"}]`); code != http.StatusBadRequest {
		t.Errorf("batches are refused, got %d", code)
	}
	if code, _ := post(t, s, `{"jsonrpc":"2.0","id":1,"method":"ping"}`, "MCP-Protocol-Version", "1999-01-01"); code != http.StatusBadRequest {
		t.Errorf("an unsupported protocol header is refused, got %d", code)
	}

	rec := httptest.NewRecorder()
	s.ServeHTTP(rec, httptest.NewRequest("GET", "/api/mcp", nil))
	if rec.Code != http.StatusMethodNotAllowed {
		t.Errorf("GET (no server-sent stream) = %d", rec.Code)
	}
}
