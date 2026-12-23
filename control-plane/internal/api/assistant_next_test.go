package api

import (
	"net/http"
	"slices"
	"strings"
	"testing"
)

func TestSplitNext(t *testing.T) {
	for name, c := range map[string]struct {
		in, text string
		next     []string
	}{
		"none":        {"Just this.", "Just this.", nil},
		"two":         {"Ten rows.\n\nNEXT: Describe trips\nNEXT: Chart trips by hour\n", "Ten rows.", []string{"Describe trips", "Chart trips by hour"}},
		"dressed up":  {"Ok.\n- **NEXT:** Describe `trips`\n\n2. next: Chart it", "Ok.", []string{"Describe trips", "Chart it"}},
		"in the text": {"NEXT: is a column.\nIt is empty.", "NEXT: is a column.\nIt is empty.", nil},
		"too many":    {"Ok.\nNEXT: a\nNEXT: b\nNEXT: b\nNEXT: c\nNEXT: d", "Ok.", []string{"a", "b", "c"}},
		"too long":    {"Ok.\nNEXT: " + strings.Repeat("x", 201), "Ok.", nil},
		"not its to do": {"Ok.\nNEXT: Review and apply the x proposal\nNEXT: Run the taxi pipeline\nNEXT: Run a query for totals\nNEXT: Propose a pipeline to clean x", "Ok.",
			[]string{"Run a query for totals", "Propose a pipeline to clean x"}},
		"only steps": {"NEXT: a", "", []string{"a"}},
	} {
		text, next := splitNext(c.in)
		if text != c.text || !slices.Equal(next, c.next) {
			t.Errorf("%s: got %q %q", name, text, next)
		}
	}
}

func TestAssistantOffersNextStepsAndLinksItsProposal(t *testing.T) {
	fake := &fakeClaude{replies: []string{
		claudeMessage("tool_use", `[{"type":"tool_use","id":"tu_1","name":"propose_change","input":{"kind":"saved_query","target":"one","title":"One","change":{"sql":"SELECT 1"}}}]`),
		claudeMessage("end_turn", `[{"type":"text","text":"Proposed.\n\nNEXT: List the datasets"}]`),
	}}
	srv := assistantServer(t, fake)
	owner, orgID := setupOwner(t, srv)
	owner.mustDo(http.StatusCreated, "POST", "/api/projects", map[string]string{"orgId": orgID, "name": "Sales", "slug": "sales"})
	got := decode[struct {
		Reply string   `json:"reply"`
		Next  []string `json:"next"`
		Steps []struct {
			SuggestionID string `json:"suggestionId"`
		} `json:"steps"`
	}](t, owner.mustDo(http.StatusOK, "POST", "/api/projects/sales/assistant", map[string]any{
		"messages": []map[string]string{{"role": "user", "text": "Propose a query"}},
	}))
	if got.Reply != "Proposed." || !slices.Equal(got.Next, []string{"List the datasets"}) || len(got.Steps) != 1 {
		t.Fatalf("reply = %+v", got)
	}
	filed := decode[[]struct {
		ID     string `json:"id"`
		Status string `json:"status"`
	}](t, owner.mustDo(http.StatusOK, "GET", "/api/projects/sales/suggestions", nil))
	if len(filed) != 1 || filed[0].ID != got.Steps[0].SuggestionID || filed[0].Status != "pending" {
		t.Fatalf("filed = %+v, step = %+v", filed, got.Steps)
	}
}
