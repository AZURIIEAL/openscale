package api

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
)

// mcpCall runs one tool over /api/mcp and returns its text and isError.
func mcpCall(t *testing.T, c *client, tool string, args map[string]any) (string, bool) {
	t.Helper()
	out := c.mustDo(http.StatusOK, "POST", "/api/mcp", map[string]any{
		"jsonrpc": "2.0", "id": 1, "method": "tools/call",
		"params": map[string]any{"name": tool, "arguments": args},
	})
	var res struct {
		Result struct {
			Content []struct {
				Text string `json:"text"`
			} `json:"content"`
			IsError bool `json:"isError"`
		} `json:"result"`
		Error *struct {
			Message string `json:"message"`
		} `json:"error"`
	}
	if err := json.Unmarshal([]byte(out), &res); err != nil || res.Error != nil || len(res.Result.Content) != 1 {
		t.Fatalf("%s: %s", tool, out)
	}
	return res.Result.Content[0].Text, res.Result.IsError
}

func tokenClient(t *testing.T, srv interface{ Close() }, owner *client) *client {
	t.Helper()
	out := owner.mustDo(http.StatusCreated, "POST", "/api/auth/tokens", map[string]string{"name": "assistant"})
	tok := decode[struct {
		Token string `json:"token"`
	}](t, out)
	bot := &client{t: t, base: owner.base, http: &http.Client{}, bearer: tok.Token}
	return bot
}

func TestMCPActsAsTheUser(t *testing.T) {
	srv := testServer(t)
	owner, orgA := setupOwner(t, srv)
	orgB := decode[struct {
		ID string `json:"id"`
	}](t, owner.mustDo(http.StatusCreated, "POST", "/api/orgs", map[string]string{"name": "Other Co"})).ID
	owner.mustDo(http.StatusCreated, "POST", "/api/projects", map[string]string{"orgId": orgA, "name": "Sales", "slug": "sales"})
	owner.mustDo(http.StatusCreated, "POST", "/api/projects", map[string]string{"orgId": orgB, "name": "Secret", "slug": "secret"})
	owner.mustDo(http.StatusCreated, "POST", "/api/projects", map[string]string{"orgId": orgA, "name": "Private", "slug": "private"})
	owner.mustDo(http.StatusOK, "PATCH", "/api/projects/private", map[string]any{"aiSettings": map[string]string{"access": "none"}})

	viewer := invite(t, srv, owner, orgA, "vic@example.com", "viewer")
	bot := tokenClient(t, srv, viewer)

	// The handshake and the tool list.
	out := bot.mustDo(http.StatusOK, "POST", "/api/mcp", map[string]any{
		"jsonrpc": "2.0", "id": 1, "method": "initialize",
		"params": map[string]any{"protocolVersion": "2025-06-18", "capabilities": map[string]any{}},
	})
	if !strings.Contains(out, `"serverInfo"`) || !strings.Contains(out, "openscale") {
		t.Fatalf("initialize: %s", out)
	}
	out = bot.mustDo(http.StatusOK, "POST", "/api/mcp", map[string]any{"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
	for _, name := range []string{"list_projects", "project_overview", "list_datasets", "describe_dataset", "run_query", "list_saved_queries", "list_pipelines", "recent_runs"} {
		if !strings.Contains(out, `"`+name+`"`) {
			t.Errorf("tool %s missing from %s", name, out)
		}
	}

	// Only the viewer's own organization, and not the project with AI access off.
	text, isErr := mcpCall(t, bot, "list_projects", nil)
	if isErr || !strings.Contains(text, `"sales"`) || strings.Contains(text, "secret") || strings.Contains(text, `"private"`) {
		t.Errorf("list_projects: %s", text)
	}
	if text, isErr := mcpCall(t, bot, "list_datasets", map[string]any{"project": "sales"}); isErr || text != "[]" {
		t.Errorf("list_datasets: %v %s", isErr, text)
	}
	if text, isErr := mcpCall(t, bot, "project_overview", map[string]any{"project": "sales"}); isErr || !strings.Contains(text, "datasets") {
		t.Errorf("project_overview: %v %s", isErr, text)
	}
	for _, slug := range []string{"secret", "private", "nope"} {
		if text, isErr := mcpCall(t, bot, "list_datasets", map[string]any{"project": slug}); !isErr || !strings.Contains(text, "not found") {
			t.Errorf("%s: %v %s", slug, isErr, text)
		}
	}
	if text, isErr := mcpCall(t, bot, "list_datasets", nil); !isErr || !strings.Contains(text, "project") {
		t.Errorf("missing argument: %v %s", isErr, text)
	}

	// Without a token there is no MCP at all.
	anon := &client{t: t, base: owner.base, http: &http.Client{}}
	if code, _ := anon.do("POST", "/api/mcp", map[string]any{"jsonrpc": "2.0", "id": 1, "method": "tools/list"}); code != http.StatusUnauthorized {
		t.Errorf("anonymous MCP: %d", code)
	}
}
