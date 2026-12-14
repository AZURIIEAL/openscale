package api

import (
	"net/http"
	"testing"
)

type appearanceBody struct {
	ThemeOverride string  `json:"themeOverride"`
	VisualMode    string  `json:"visualMode"`
	AccentID      string  `json:"accentId"`
	ShadowScale   float64 `json:"shadowScale"`
	UIScale       float64 `json:"uiScale"`
	ChartStyle    string  `json:"chartStyle"`
}

func TestAppearanceIsPerUser(t *testing.T) {
	srv := testServer(t)
	owner, orgID := setupOwner(t, srv)
	viewer := invite(t, srv, owner, orgID, "vic@example.com", "viewer")

	// Nobody has chosen yet: both see the install's defaults.
	def := decode[appearanceBody](t, viewer.mustDo(http.StatusOK, "GET", "/api/appearance-settings", nil))
	if def.ThemeOverride != "light" || def.UIScale != 1 || def.ChartStyle != "hatch" {
		t.Fatalf("defaults = %+v", def)
	}

	dark := appearanceBody{ThemeOverride: "dark", VisualMode: "flat", AccentID: "violet", ShadowScale: 1.2, UIScale: 1.1, ChartStyle: "lollipop"}
	owner.mustDo(http.StatusOK, "PUT", "/api/appearance-settings", dark)

	got := decode[appearanceBody](t, owner.mustDo(http.StatusOK, "GET", "/api/appearance-settings", nil))
	if got != dark {
		t.Errorf("owner reads back %+v, want %+v", got, dark)
	}
	// Even a viewer may choose their own look, and the owner's is not theirs.
	if got := decode[appearanceBody](t, viewer.mustDo(http.StatusOK, "GET", "/api/appearance-settings", nil)); got != def {
		t.Errorf("viewer sees the owner's choice: %+v", got)
	}
	mine := def
	mine.AccentID = "amber"
	viewer.mustDo(http.StatusOK, "PUT", "/api/appearance-settings", mine)
	if got := decode[appearanceBody](t, owner.mustDo(http.StatusOK, "GET", "/api/appearance-settings", nil)); got != dark {
		t.Errorf("the viewer's change reached the owner: %+v", got)
	}
}

func TestAppearanceRejectsNonsense(t *testing.T) {
	srv := testServer(t)
	owner, _ := setupOwner(t, srv)
	owner.mustDo(http.StatusOK, "PUT", "/api/appearance-settings", appearanceBody{
		ThemeOverride: "dark", VisualMode: "flat", AccentID: "teal", ShadowScale: 1, UIScale: 1, ChartStyle: "grid"})
	ok := appearanceBody{ThemeOverride: "dark", VisualMode: "flat", AccentID: "teal", ShadowScale: 1, UIScale: 1, ChartStyle: "grid"}
	for name, body := range map[string]appearanceBody{
		"theme":     {ThemeOverride: "purple", VisualMode: ok.VisualMode, AccentID: ok.AccentID, ShadowScale: 1, UIScale: 1, ChartStyle: "grid"},
		"ui scale":  {ThemeOverride: ok.ThemeOverride, VisualMode: ok.VisualMode, AccentID: ok.AccentID, ShadowScale: 1, UIScale: 40, ChartStyle: "grid"},
		"shadow":    {ThemeOverride: ok.ThemeOverride, VisualMode: ok.VisualMode, AccentID: ok.AccentID, ShadowScale: -1, UIScale: 1, ChartStyle: "grid"},
		"no accent": {ThemeOverride: ok.ThemeOverride, VisualMode: ok.VisualMode, ShadowScale: 1, UIScale: 1, ChartStyle: "grid"},
		"chart":     {ThemeOverride: ok.ThemeOverride, VisualMode: ok.VisualMode, AccentID: ok.AccentID, ShadowScale: 1, UIScale: 1, ChartStyle: "<b>"},
	} {
		if code, out := owner.do("PUT", "/api/appearance-settings", body); code != http.StatusBadRequest {
			t.Errorf("%s: got %d %s, want 400", name, code, out)
		}
	}
}
