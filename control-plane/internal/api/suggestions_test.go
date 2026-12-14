package api

import (
	"net/http"
	"strings"
	"testing"
)

type suggestionJSON struct {
	ID         string `json:"id"`
	Kind       string `json:"kind"`
	Target     string `json:"target"`
	Status     string `json:"status"`
	LastError  string `json:"lastError"`
	ProposedBy struct {
		Email string `json:"email"`
	} `json:"proposedBy"`
	DecidedBy *struct {
		Email string `json:"email"`
	} `json:"decidedBy"`
}

func TestSuggestionsWaitForAPerson(t *testing.T) {
	srv, _ := catalogServer(t)
	owner, orgID := setupOwner(t, srv)
	owner.mustDo(http.StatusCreated, "POST", "/api/projects", map[string]string{"orgId": orgID, "name": "Sales", "slug": "sales"})
	editor := invite(t, srv, owner, orgID, "eve@example.com", "editor")
	viewer := invite(t, srv, owner, orgID, "vic@example.com", "viewer")
	agent := tokenClient(t, srv, viewer) // the viewer's assistant
	const base = "/api/projects/sales/suggestions"

	// Anyone who can read may propose; nothing changes yet.
	out := agent.mustDo(http.StatusCreated, "POST", base, map[string]any{
		"kind": "saved_query", "target": "revenue_by_month", "title": "Monthly revenue",
		"rationale": "Asked for twice this week.", "change": map[string]any{"sql": "SELECT 1 AS n"},
	})
	q := decode[suggestionJSON](t, out)
	if q.Status != "pending" || q.ProposedBy.Email != "vic@example.com" {
		t.Fatalf("proposed = %+v", q)
	}
	agent.mustDo(http.StatusBadRequest, "POST", base, map[string]any{
		"kind": "saved_query", "target": "x", "title": "Sneaky", "change": map[string]any{"sql": "DELETE FROM t"},
	})
	if got := owner.mustDo(http.StatusOK, "GET", "/api/projects/sales/saved-queries", nil); strings.Contains(got, "revenue_by_month") {
		t.Fatal("a proposal changed the project before anyone applied it")
	}
	list := decode[[]suggestionJSON](t, editor.mustDo(http.StatusOK, "GET", base+"?status=pending", nil))
	if len(list) != 1 || list[0].ID != q.ID {
		t.Fatalf("pending = %+v", list)
	}

	// Applying is a write: the viewer may not, the editor may.
	viewer.mustDo(http.StatusForbidden, "POST", base+"/"+q.ID+"/apply", nil)
	out = editor.mustDo(http.StatusOK, "POST", base+"/"+q.ID+"/apply", nil)
	if s := decode[suggestionJSON](t, out); s.Status != "applied" || s.DecidedBy == nil || s.DecidedBy.Email != "eve@example.com" {
		t.Errorf("applied = %+v", s)
	}
	if got := owner.mustDo(http.StatusOK, "GET", "/api/projects/sales/saved-queries", nil); !strings.Contains(got, "revenue_by_month") {
		t.Errorf("not applied: %s", got)
	}
	editor.mustDo(http.StatusConflict, "POST", base+"/"+q.ID+"/apply", nil)

	// A pipeline is created when it doesn't exist.
	steps := []map[string]any{{"jobType": "validate", "params": map[string]any{"dataset": "raw", "output": "clean"}}}
	p := decode[suggestionJSON](t, agent.mustDo(http.StatusCreated, "POST", base, map[string]any{
		"kind": "pipeline", "target": "nightly", "title": "Validate nightly", "change": map[string]any{"steps": steps, "schedule": "@daily"},
	}))
	editor.mustDo(http.StatusOK, "POST", base+"/"+p.ID+"/apply", nil)
	if got := owner.mustDo(http.StatusOK, "GET", "/api/projects/sales/pipelines", nil); !strings.Contains(got, `"nightly"`) || !strings.Contains(got, "@daily") {
		t.Errorf("pipeline not created: %s", got)
	}

	// One the project refuses stays pending, with the reason.
	bad := decode[suggestionJSON](t, agent.mustDo(http.StatusCreated, "POST", base, map[string]any{
		"kind": "pipeline", "target": "broken", "title": "Unknown job", "change": map[string]any{"steps": []map[string]any{{"jobType": "teleport"}}},
	}))
	if code, msg := editor.do("POST", base+"/"+bad.ID+"/apply", nil); code != http.StatusUnprocessableEntity || !strings.Contains(msg, "teleport") {
		t.Errorf("bad apply: %d %s", code, msg)
	}
	list = decode[[]suggestionJSON](t, editor.mustDo(http.StatusOK, "GET", base+"?status=pending", nil))
	if len(list) != 1 || list[0].ID != bad.ID || !strings.Contains(list[0].LastError, "teleport") {
		t.Errorf("after a failed apply: %+v", list)
	}

	// The proposer may withdraw their own; others need write access.
	other := invite(t, srv, owner, orgID, "val@example.com", "viewer")
	other.mustDo(http.StatusForbidden, "POST", base+"/"+bad.ID+"/dismiss", nil)
	out = viewer.mustDo(http.StatusOK, "POST", base+"/"+bad.ID+"/dismiss", nil)
	if s := decode[suggestionJSON](t, out); s.Status != "dismissed" {
		t.Errorf("dismissed = %+v", s)
	}
	all := decode[[]suggestionJSON](t, editor.mustDo(http.StatusOK, "GET", base, nil))
	if len(all) != 3 {
		t.Errorf("history keeps all three: %+v", all)
	}
}

func TestAssistantsProposeOverMCP(t *testing.T) {
	srv := testServer(t)
	owner, orgID := setupOwner(t, srv)
	owner.mustDo(http.StatusCreated, "POST", "/api/projects", map[string]string{"orgId": orgID, "name": "Sales", "slug": "sales"})
	bot := tokenClient(t, srv, owner)

	text, isErr := mcpCall(t, bot, "propose_change", map[string]any{
		"project": "sales", "kind": "saved_query", "target": "top_customers", "title": "Top customers",
		"rationale": "For the weekly review.", "change": map[string]any{"sql": "SELECT 1"},
	})
	if isErr || !strings.Contains(text, `"pending"`) {
		t.Fatalf("propose_change: %s", text)
	}
	if text, isErr := mcpCall(t, bot, "propose_change", map[string]any{
		"project": "sales", "kind": "saved_query", "target": "x", "title": "t", "change": map[string]any{"sql": "DROP TABLE t"},
	}); !isErr || !strings.Contains(text, "invalid") {
		t.Errorf("a bad proposal: %v %s", isErr, text)
	}
	if text, isErr := mcpCall(t, bot, "list_suggestions", map[string]any{"project": "sales"}); isErr || !strings.Contains(text, "top_customers") {
		t.Errorf("list_suggestions: %s", text)
	}
	// Even its owner's assistant never applies anything itself.
	if got := owner.mustDo(http.StatusOK, "GET", "/api/projects/sales/saved-queries", nil); strings.Contains(got, "top_customers") {
		t.Error("proposing applied the change")
	}
}
