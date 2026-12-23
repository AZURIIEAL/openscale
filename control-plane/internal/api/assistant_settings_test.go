package api

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/AZURIIEAL/openscale/control-plane/internal/db/dbtest"
	"github.com/AZURIIEAL/openscale/control-plane/internal/metrics"
)

type assistantSettingsBody struct {
	Provider  string `json:"provider"`
	Providers []struct {
		ID, Key, Ending string
	} `json:"providers"`
}

// settingsServer is an install whose Groq accepts only good keys; Claude's
// key comes from the environment.
func settingsServer(t *testing.T, authCfg AuthConfig) *httptest.Server {
	t.Helper()
	groq := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case !strings.HasPrefix(r.Header.Get("Authorization"), "Bearer gsk-good"):
			http.Error(w, "bad key", http.StatusUnauthorized)
		case r.URL.Path == "/chat/completions":
			_, _ = w.Write([]byte(groqSays("stop", `{"role":"assistant","content":"asked with `+r.Header.Get("Authorization")+`"}`).body))
		}
	}))
	t.Cleanup(groq.Close)
	d := dbtest.New(t)
	srv := httptest.NewServer(NewRouter(Deps{
		DB: d, Metrics: metrics.New(d), FrontendOrigin: "http://localhost:5173", Auth: authCfg,
		Assistant: AssistantConfig{Claude: ProviderConfig{APIKey: "server-claude-key"}, Groq: ProviderConfig{BaseURL: groq.URL}},
	}))
	t.Cleanup(srv.Close)
	return srv
}

func TestAssistantSettings(t *testing.T) {
	srv := settingsServer(t, AuthConfig{SessionTTL: time.Hour, AllowOrgCreation: true})
	owner, orgID := setupOwner(t, srv)
	const path = "/api/assistant/settings"

	raw := owner.mustDo(http.StatusOK, "GET", path, nil)
	if got := decode[assistantSettingsBody](t, raw); got.Provider != "claude" || got.Providers[0].Key != "server" || got.Providers[1].Key != "" {
		t.Fatalf("before = %+v", got)
	}
	if strings.Contains(raw, "server-claude-key") {
		t.Error("settings carry the environment's key")
	}
	owner.mustDo(http.StatusNotFound, "GET", "/api/assistant/keys/claude", nil)

	// Refused: an unknown provider, no key, a malformed key, one Groq rejects.
	for _, in := range []map[string]string{{"provider": "x"}, {"provider": "groq"}, {"provider": "groq", "apiKey": "a b"}, {"provider": "groq", "apiKey": "gsk-bad"}} {
		owner.mustDo(http.StatusBadRequest, "PUT", path, in)
	}

	raw = owner.mustDo(http.StatusOK, "PUT", path, map[string]string{"provider": "groq", "apiKey": " gsk-good-key-1234 "})
	if got := decode[assistantSettingsBody](t, raw); got.Provider != "groq" || got.Providers[1].Key != "saved" || got.Providers[1].Ending != "1234" || strings.Contains(raw, "gsk-good") {
		t.Fatalf("after = %s", raw)
	}
	if out := owner.mustDo(http.StatusOK, "GET", "/api/assistant/keys/groq", nil); !strings.Contains(out, `"gsk-good-key-1234"`) {
		t.Errorf("reveal = %s", out)
	}

	// It answers at once, as the default, with the saved key.
	owner.mustDo(http.StatusCreated, "POST", "/api/projects", map[string]string{"orgId": orgID, "name": "Sales", "slug": "sales"})
	ask := map[string]any{"messages": []map[string]string{{"role": "user", "text": "hi"}}}
	if out := owner.mustDo(http.StatusOK, "POST", "/api/projects/sales/assistant", ask); !strings.Contains(out, "gsk-good-key-1234") {
		t.Errorf("chat = %s", out)
	}

	// Choosing a provider again needs no key; its key stays.
	owner.mustDo(http.StatusOK, "PUT", path, map[string]string{"provider": "claude"})
	got := decode[assistantSettingsBody](t, owner.mustDo(http.StatusOK, "DELETE", "/api/assistant/keys/groq", nil))
	if got.Provider != "claude" || got.Providers[1].Key != "" {
		t.Errorf("after delete = %+v", got)
	}
}

func TestAssistantKeysAreForTheInstanceAdminInABrowser(t *testing.T) {
	srv := settingsServer(t, AuthConfig{SessionTTL: time.Hour, AllowOrgCreation: true})
	owner, orgID := setupOwner(t, srv)
	owner.mustDo(http.StatusOK, "PUT", "/api/assistant/settings", map[string]string{"provider": "groq", "apiKey": "gsk-good-key-1234"})
	token := newClient(t, srv)
	token.bearer = decode[struct {
		Token string `json:"token"`
	}](t, owner.mustDo(http.StatusCreated, "POST", "/api/auth/tokens", map[string]any{"name": "script"})).Token
	token.mustDo(http.StatusOK, "GET", "/api/assistant", nil)
	for name, c := range map[string]*client{"org admin": invite(t, srv, owner, orgID, "al@example.com", "admin"), "api token": token} {
		for _, req := range [][2]string{{"GET", "/api/assistant/settings"}, {"PUT", "/api/assistant/settings"}, {"GET", "/api/assistant/keys/groq"}, {"DELETE", "/api/assistant/keys/groq"}} {
			if code, _ := c.do(req[0], req[1], map[string]string{"provider": "groq"}); code != http.StatusForbidden {
				t.Errorf("%s: %s %s = %d", name, req[0], req[1], code)
			}
		}
	}
}
