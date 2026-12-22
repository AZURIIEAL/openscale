package api

import (
	"net/http"
	"testing"
)

type appearanceBody struct {
	ThemeOverride string  `json:"themeOverride"`
	AccentID      string  `json:"accentId"`
	UIScale       float64 `json:"uiScale"`
	ChartStyle    string  `json:"chartStyle"`
}

func TestAppearanceIsPerUser(t *testing.T) {
	srv := testServer(t)
	owner, orgID := setupOwner(t, srv)
	viewer := invite(t, srv, owner, orgID, "vic@example.com", "viewer")

	// Nobody has chosen yet: both see the install's defaults.
	def := decode[appearanceBody](t, viewer.mustDo(http.StatusOK, "GET", "/api/appearance-settings", nil))
	if def.ThemeOverride != "dark" || def.AccentID != "lamp" || def.UIScale != 1 || def.ChartStyle != "hatch" {
		t.Fatalf("defaults = %+v", def)
	}

	chosen := appearanceBody{ThemeOverride: "light", AccentID: "violet", UIScale: 1.1, ChartStyle: "lollipop"}
	owner.mustDo(http.StatusOK, "PUT", "/api/appearance-settings", chosen)

	got := decode[appearanceBody](t, owner.mustDo(http.StatusOK, "GET", "/api/appearance-settings", nil))
	if got != chosen {
		t.Errorf("owner reads back %+v, want %+v", got, chosen)
	}
	// Even a viewer may choose their own look, and the owner's is not theirs.
	if got := decode[appearanceBody](t, viewer.mustDo(http.StatusOK, "GET", "/api/appearance-settings", nil)); got != def {
		t.Errorf("viewer sees the owner's choice: %+v", got)
	}
	mine := def
	mine.AccentID = "amber"
	viewer.mustDo(http.StatusOK, "PUT", "/api/appearance-settings", mine)
	if got := decode[appearanceBody](t, owner.mustDo(http.StatusOK, "GET", "/api/appearance-settings", nil)); got != chosen {
		t.Errorf("the viewer's change reached the owner: %+v", got)
	}
}

func TestAppearanceRejectsNonsense(t *testing.T) {
	srv := testServer(t)
	owner, _ := setupOwner(t, srv)
	owner.mustDo(http.StatusOK, "PUT", "/api/appearance-settings", appearanceBody{
		ThemeOverride: "dark", AccentID: "teal", UIScale: 1, ChartStyle: "grid"})
	ok := appearanceBody{ThemeOverride: "dark", AccentID: "teal", UIScale: 1, ChartStyle: "grid"}
	for name, body := range map[string]appearanceBody{
		"theme":     {ThemeOverride: "purple", AccentID: ok.AccentID, UIScale: 1, ChartStyle: "grid"},
		"ui scale":  {ThemeOverride: ok.ThemeOverride, AccentID: ok.AccentID, UIScale: 40, ChartStyle: "grid"},
		"no accent": {ThemeOverride: ok.ThemeOverride, UIScale: 1, ChartStyle: "grid"},
		"chart":     {ThemeOverride: ok.ThemeOverride, AccentID: ok.AccentID, UIScale: 1, ChartStyle: "<b>"},
	} {
		if code, out := owner.do("PUT", "/api/appearance-settings", body); code != http.StatusBadRequest {
			t.Errorf("%s: got %d %s, want 400", name, code, out)
		}
	}
}
