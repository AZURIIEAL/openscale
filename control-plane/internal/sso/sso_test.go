package sso

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
)

func TestAuthCodeURL(t *testing.T) {
	p := Google("cid", "secret")
	u, err := url.Parse(p.AuthCodeURL("https://data.example.com/api/auth/sso/google/callback", "st", "verifier"))
	if err != nil {
		t.Fatal(err)
	}
	q := u.Query()
	if u.Host != "accounts.google.com" || q.Get("client_id") != "cid" || q.Get("state") != "st" ||
		q.Get("response_type") != "code" || q.Get("redirect_uri") != "https://data.example.com/api/auth/sso/google/callback" {
		t.Errorf("url = %s", u)
	}
	if q.Get("scope") != "openid email profile" || q.Get("code_challenge_method") != "S256" || q.Get("code_challenge") != Challenge("verifier") {
		t.Errorf("scope/pkce: %s", u.RawQuery)
	}
	gh, _ := url.Parse(GitHub("gid", "s").AuthCodeURL("https://x/cb", "st", "verifier"))
	if gh.Host != "github.com" || gh.Query().Get("scope") != "read:user user:email" {
		t.Errorf("github url = %s", gh)
	}
}

func TestChallengeIsS256(t *testing.T) {
	// RFC 7636 appendix B.
	if got := Challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"); got != "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM" {
		t.Errorf("challenge = %s", got)
	}
}

func TestNewStateIsRandom(t *testing.T) {
	a, av, err := NewState()
	b, _, _ := NewState()
	if err != nil || a == b || len(a) < 20 || len(av) < 43 {
		t.Errorf("state %q %q verifier %q err %v", a, b, av, err)
	}
}

func TestSafeNext(t *testing.T) {
	cases := map[string]string{
		"":                   "/",
		"/p/sales/home":      "/p/sales/home",
		"/p/x?tab=1":         "/p/x?tab=1",
		"//evil.com":         "/",
		"https://evil.com/x": "/",
		"/\\evil.com":        "/",
		"relative":           "/",
		"/ok\nx":             "/",
	}
	for in, want := range cases {
		if got := SafeNext(in); got != want {
			t.Errorf("SafeNext(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestParseGitHub(t *testing.T) {
	user := []byte(`{"id":42,"login":"octo","name":"Octo Cat"}`)
	emails := []byte(`[{"email":"old@x.com","primary":false,"verified":true},{"email":"Octo@Example.com","primary":true,"verified":true}]`)
	id, err := ParseGitHub(user, emails)
	if err != nil || id.Subject != "42" || id.Email != "octo@example.com" || id.Name != "Octo Cat" || !id.EmailVerified {
		t.Fatalf("id = %+v err %v", id, err)
	}
	id, _ = ParseGitHub([]byte(`{"id":7,"login":"nameless"}`), []byte(`[{"email":"a@x.com","primary":true,"verified":false}]`))
	if id.EmailVerified || id.Name != "nameless" {
		t.Errorf("unverified primary: %+v", id)
	}
	if _, err := ParseGitHub([]byte(`{"login":"x"}`), []byte(`[]`)); err == nil {
		t.Error("no id should fail")
	}
}

func TestParseGoogle(t *testing.T) {
	id, err := ParseGoogle([]byte(`{"sub":"1099","email":"Ann@Example.com","email_verified":true,"name":"Ann"}`))
	if err != nil || id.Subject != "1099" || id.Email != "ann@example.com" || !id.EmailVerified || id.Name != "Ann" {
		t.Fatalf("id = %+v err %v", id, err)
	}
	id, _ = ParseGoogle([]byte(`{"sub":"1","email":"b@x.com","email_verified":"false"}`))
	if id.EmailVerified {
		t.Error("string false must not count as verified")
	}
	if _, err := ParseGoogle([]byte(`{"email":"a@x.com"}`)); err == nil {
		t.Error("no sub should fail")
	}
}

// A fake provider: token endpoint and user endpoints.
func TestIdentifyAgainstAFakeProvider(t *testing.T) {
	var tokenForm url.Values
	mux := http.NewServeMux()
	mux.HandleFunc("/token", func(w http.ResponseWriter, r *http.Request) {
		_ = r.ParseForm()
		tokenForm = r.PostForm
		if r.Header.Get("Accept") != "application/json" {
			t.Error("token request should ask for JSON")
		}
		_ = json.NewEncoder(w).Encode(map[string]string{"access_token": "at-1", "token_type": "bearer"})
	})
	mux.HandleFunc("/user", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer at-1" {
			http.Error(w, "no", 401)
			return
		}
		_, _ = w.Write([]byte(`{"id":5,"login":"dev","name":"Dev"}`))
	})
	mux.HandleFunc("/emails", func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`[{"email":"dev@example.com","primary":true,"verified":true}]`))
	})
	srv := httptest.NewServer(mux)
	defer srv.Close()

	p := GitHub("cid", "csecret")
	p.TokenURL, p.UserURL, p.EmailsURL = srv.URL+"/token", srv.URL+"/user", srv.URL+"/emails"
	id, err := p.Identify(context.Background(), srv.Client(), "code-1", "https://x/cb", "ver")
	if err != nil {
		t.Fatal(err)
	}
	if id.Provider != "github" || id.Subject != "5" || id.Email != "dev@example.com" {
		t.Errorf("id = %+v", id)
	}
	if tokenForm.Get("code") != "code-1" || tokenForm.Get("client_secret") != "csecret" || tokenForm.Get("redirect_uri") != "https://x/cb" {
		t.Errorf("token form = %v", tokenForm)
	}

	// A refused code surfaces as an error, not an identity.
	p.TokenURL = srv.URL + "/nope"
	if _, err := p.Identify(context.Background(), srv.Client(), "bad", "https://x/cb", "ver"); err == nil || !strings.Contains(err.Error(), "token") {
		t.Errorf("err = %v", err)
	}
}

func TestEnabled(t *testing.T) {
	list := Enabled(Config{GitHubClientID: "g", GitHubClientSecret: "s", GoogleClientID: "only-id"})
	if len(list) != 1 || list[0].Name != "github" {
		t.Errorf("enabled = %+v", list)
	}
}
