// Package mcp is a small Model Context Protocol server: tools only, over
// the streamable HTTP transport answered with plain JSON (no server-sent
// stream, no sessions). It knows nothing about OpenScale: callers give it
// tools, and the HTTP layer around it decides who the caller is.
package mcp

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"slices"
)

// LatestVersion is the newest protocol revision this server speaks.
const LatestVersion = "2025-06-18"

// Supported are the protocol revisions a client may ask for.
var Supported = []string{LatestVersion, "2025-03-26", "2024-11-05"}

const maxBody = 1 << 20

// Tool is one callable tool. Call returns a JSON-encodable value, or an
// error the model is shown (with isError set).
type Tool struct {
	Name        string
	Description string
	// Writes marks a tool that changes something (readOnlyHint false).
	Writes      bool
	InputSchema json.RawMessage
	Call        func(ctx context.Context, args json.RawMessage) (any, error)
}

// Prop is one property of a tool's input schema.
type Prop struct {
	Type        string `json:"type"`
	Description string `json:"description,omitempty"`
}

// Object builds an object input schema with the given properties.
func Object(props map[string]Prop, required ...string) json.RawMessage {
	schema := map[string]any{"type": "object", "properties": props}
	if props == nil {
		schema["properties"] = map[string]Prop{}
	}
	if len(required) > 0 {
		schema["required"] = required
	}
	raw, _ := json.Marshal(schema)
	return raw
}

// Server answers MCP requests with its tools.
type Server struct {
	Name, Version string
	Instructions  string
	Tools         []Tool
}

type message struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id,omitempty"`
	Method  string          `json:"method,omitempty"`
	Params  json.RawMessage `json:"params,omitempty"`
	Result  json.RawMessage `json:"result,omitempty"`
	Error   json.RawMessage `json:"error,omitempty"`
}

type rpcError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
}

const (
	codeParse          = -32700
	codeInvalidRequest = -32600
	codeNoMethod       = -32601
	codeInvalidParams  = -32602
)

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.Header().Set("Allow", "POST")
		http.Error(w, "this MCP server answers POST only", http.StatusMethodNotAllowed)
		return
	}
	if v := r.Header.Get("MCP-Protocol-Version"); v != "" && !slices.Contains(Supported, v) {
		writeError(w, http.StatusBadRequest, nil, codeInvalidRequest, "unsupported MCP-Protocol-Version "+v)
		return
	}
	raw, err := io.ReadAll(io.LimitReader(r.Body, maxBody+1))
	if err != nil || len(raw) > maxBody {
		writeError(w, http.StatusBadRequest, nil, codeParse, "the request body is unreadable or too large")
		return
	}
	if trimmed := bytes.TrimSpace(raw); len(trimmed) > 0 && trimmed[0] == '[' {
		writeError(w, http.StatusBadRequest, nil, codeInvalidRequest, "batches are not supported")
		return
	}
	var msg message
	if err := json.Unmarshal(raw, &msg); err != nil {
		writeError(w, http.StatusBadRequest, nil, codeParse, "invalid JSON")
		return
	}
	if msg.JSONRPC != "2.0" {
		writeError(w, http.StatusBadRequest, msg.ID, codeInvalidRequest, `jsonrpc must be "2.0"`)
		return
	}
	// Notifications and the client's answers to us need no reply.
	if len(msg.ID) == 0 || msg.Method == "" {
		w.WriteHeader(http.StatusAccepted)
		return
	}

	result, rerr := s.handle(r.Context(), msg)
	if rerr != nil {
		writeError(w, http.StatusOK, msg.ID, rerr.Code, rerr.Message)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"jsonrpc": "2.0", "id": msg.ID, "result": result})
}

func (s *Server) handle(ctx context.Context, msg message) (any, *rpcError) {
	switch msg.Method {
	case "initialize":
		var p struct {
			ProtocolVersion string `json:"protocolVersion"`
		}
		_ = json.Unmarshal(msg.Params, &p)
		version := LatestVersion
		if slices.Contains(Supported, p.ProtocolVersion) {
			version = p.ProtocolVersion
		}
		return map[string]any{
			"protocolVersion": version,
			"capabilities":    map[string]any{"tools": map[string]any{"listChanged": false}},
			"serverInfo":      map[string]string{"name": s.Name, "version": s.Version},
			"instructions":    s.Instructions,
		}, nil
	case "ping":
		return map[string]any{}, nil
	case "tools/list":
		tools := make([]map[string]any, 0, len(s.Tools))
		for _, t := range s.Tools {
			tools = append(tools, map[string]any{
				"name":        t.Name,
				"description": t.Description,
				"inputSchema": t.InputSchema,
				"annotations": map[string]bool{"readOnlyHint": !t.Writes, "destructiveHint": false, "openWorldHint": false},
			})
		}
		return map[string]any{"tools": tools}, nil
	case "tools/call":
		var p struct {
			Name      string          `json:"name"`
			Arguments json.RawMessage `json:"arguments"`
		}
		if err := json.Unmarshal(msg.Params, &p); err != nil {
			return nil, &rpcError{codeInvalidParams, "invalid tools/call params"}
		}
		i := slices.IndexFunc(s.Tools, func(t Tool) bool { return t.Name == p.Name })
		if i < 0 {
			return nil, &rpcError{codeInvalidParams, fmt.Sprintf("unknown tool %q", p.Name)}
		}
		if len(p.Arguments) == 0 || string(p.Arguments) == "null" {
			p.Arguments = json.RawMessage(`{}`)
		}
		return callResult(s.Tools[i].Call(ctx, p.Arguments)), nil
	}
	return nil, &rpcError{codeNoMethod, fmt.Sprintf("method %q is not supported", msg.Method)}
}

// callResult turns a tool's return into a tools/call result: the value as
// JSON text (and as structuredContent when it is an object), or the error
// as text with isError set.
func callResult(v any, err error) map[string]any {
	if err != nil {
		return map[string]any{"content": []map[string]string{{"type": "text", "text": err.Error()}}, "isError": true}
	}
	raw, merr := json.Marshal(v)
	if merr != nil {
		return callResult(nil, errors.New("the result could not be encoded"))
	}
	out := map[string]any{"content": []map[string]string{{"type": "text", "text": string(raw)}}}
	if trimmed := bytes.TrimSpace(raw); len(trimmed) > 0 && trimmed[0] == '{' {
		out["structuredContent"] = json.RawMessage(raw)
	}
	return out
}

func writeError(w http.ResponseWriter, status int, id json.RawMessage, code int, msg string) {
	if len(id) == 0 {
		id = json.RawMessage("null")
	}
	writeJSON(w, status, map[string]any{"jsonrpc": "2.0", "id": id, "error": rpcError{code, msg}})
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}
