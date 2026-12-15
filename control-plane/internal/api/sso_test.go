package api

import (
	"encoding/json"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/AZURIIEAL/openscale/control-plane/internal/db/dbtest"
	"github.com/AZURIIEAL/openscale/control-plane/internal/metrics"
	"github.com/AZURIIEAL/openscale/control-plane/internal/sso"
)

// fakeGitHub plays GitHub's token and user endpoints for whoever it is set to.
type fakeGitHub struct {
	mu       sync.Mutex
	id       int
	email    string
	verified bool
	srv      *httptest.Server
}

func newFakeGitHub(t *testing.T) *fakeGitHub {
	f := &fakeGitHub{}
	mux := http.NewServeMux()
	mux.HandleFunc("/token", func(w http.ResponseWriter, r *http.Request) {
		_ = r.ParseForm()
		if r.PostForm.Get("code") != "good-code" {
			_ = json.NewEncoder(w).Encode(map[string]string{"error": "bad_verification_code"})
			return
		}
		_ = json.NewEncoder(w).Encode(map[string]string{"access_token": "at"})
	})
	mux.HandleFunc("/user", func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		defer f.mu.Unlock()
		_ = json.NewEncoder(w).Encode(map[string]any{"id": f.id, "login": "someone", "name": "Some One"})
	})
	mux.HandleFunc("/emails", func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		defer f.mu.Unlock()
		_ = json.NewEncoder(w).Encode([]map[string]any{{"email": f.email, "primary": true, "verified": f.verified}})
	})
	f.srv = httptest.NewServer(mux)
	t.Cleanup(f.srv.Close)
	return f
}

func (f *fakeGitHub) as(id int, email string, verified bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.id, f.email, f.verified = id, email, verified
}

func (f *fakeGitHub) provider() sso.Provider {
	p := sso.GitHub("client-1", "secret-1")
	p.AuthURL, p.TokenURL = f.srv.URL+"/authorize", f.srv.URL+"/token"
	p.UserURL, p.EmailsURL = f.srv.URL+"/user", f.srv.URL+"/emails"
	return p
}

func ssoServer(t *testing.T, providers ...sso.Provider) *httptest.Server {
	t.Helper()
	d := dbtest.New(t)
	srv := httptest.NewServer(NewRouter(Deps{
		DB:             d,
		Metrics:        metrics.New(d),
		FrontendOrigin: "http://localhost:5173",
		Auth:           AuthConfig{SessionTTL: time.Hour, AllowOrgCreation: true, SSO: providers},
	}))
	t.Cleanup(srv.Close)
	return srv
}

// browser doesn't follow redirects, so each hop can be checked.
func browser(t *testing.T, srv *httptest.Server) *client {
	jar, _ := cookiejar.New(nil)
	return &client{t: t, base: srv.URL, http: &http.Client{Jar: jar, CheckRedirect: func(*http.Request, []*http.Request) error {
		return http.ErrUseLastResponse
	}}}
}

// signInWith runs the whole round trip and returns where the browser lands.
func signInWith(t *testing.T, b *client, next, code string, tamper bool) string {
	t.Helper()
	res, err := b.http.Get(b.base + "/api/auth/sso/github?next=" + url.QueryEscape(next))
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != http.StatusFound {
		t.Fatalf("start: status %d", res.StatusCode)
	}
	to, _ := url.Parse(res.Header.Get("Location"))
	q := to.Query()
	if to.Path != "/authorize" || q.Get("client_id") != "client-1" || q.Get("redirect_uri") != b.base+"/api/auth/sso/github/callback" {
		t.Fatalf("sent to %s", to)
	}
	state := q.Get("state")
	if tamper {
		state += "x"
	}
	res, err = b.http.Get(b.base + "/api/auth/sso/github/callback?code=" + code + "&state=" + url.QueryEscape(state))
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != http.StatusFound {
		t.Fatalf("callback: status %d", res.StatusCode)
	}
	return res.Header.Get("Location")
}

func TestSSOListsConfiguredProviders(t *testing.T) {
	srv := ssoServer(t, newFakeGitHub(t).provider())
	out := newClient(t, srv).mustDo(http.StatusOK, "GET", "/api/auth/sso", nil)
	if !strings.Contains(out, `"name":"github"`) || !strings.Contains(out, `"label":"GitHub"`) || strings.Contains(out, "secret") {
		t.Errorf("providers = %s", out)
	}
	if code, _ := newClient(t, srv).do("GET", "/api/auth/sso/google", nil); code != http.StatusNotFound {
		t.Errorf("unconfigured provider: %d", code)
	}
	if out := newClient(t, testServer(t)).mustDo(http.StatusOK, "GET", "/api/auth/sso", nil); strings.TrimSpace(out) != "[]" {
		t.Errorf("no providers = %s", out)
	}
}

func TestSSOSignsInOnlyKnownPeople(t *testing.T) {
	gh := newFakeGitHub(t)
	srv := ssoServer(t, gh.provider())
	owner, orgID := setupOwner(t, srv)

	// A stranger with a verified address gets nothing.
	gh.as(1, "stranger@example.com", true)
	if got := signInWith(t, browser(t, srv), "/", "good-code", false); got != "/?sso_error=no_account" {
		t.Errorf("stranger lands on %s", got)
	}

	// An invited address joins with the invitation's role, without a password.
	owner.mustDo(http.StatusCreated, "POST", "/api/orgs/"+orgID+"/invitations", map[string]string{"email": "bob@example.com", "role": "editor"})
	gh.as(2, "Bob@Example.com", true)
	bob := browser(t, srv)
	if got := signInWith(t, bob, "/p/sales/home", "good-code", false); got != "/p/sales/home" {
		t.Fatalf("bob lands on %s", got)
	}
	st := decode[statusBody](t, bob.mustDo(http.StatusOK, "GET", "/api/auth/status", nil))
	if st.User == nil || st.User.Email != "bob@example.com" || len(st.Orgs) != 1 || st.Orgs[0].Role != "editor" {
		t.Fatalf("bob status = %+v", st)
	}

	// The owner links GitHub by signing in with the same address, and sees it on their account.
	gh.as(3, "ada@example.com", true)
	ada := browser(t, srv)
	if got := signInWith(t, ada, "https://evil.example/", "good-code", false); got != "/" {
		t.Errorf("an outside next must fall back to /, got %s", got)
	}
	if out := ada.mustDo(http.StatusOK, "GET", "/api/auth/identities", nil); !strings.Contains(out, `"provider":"github"`) {
		t.Errorf("identities = %s", out)
	}
}

func TestSSORefusesBadRoundTrips(t *testing.T) {
	gh := newFakeGitHub(t)
	srv := ssoServer(t, gh.provider())
	setupOwner(t, srv)
	gh.as(3, "ada@example.com", true)

	if got := signInWith(t, browser(t, srv), "/", "good-code", true); got != "/?sso_error=state" {
		t.Errorf("forged state: %s", got)
	}
	if got := signInWith(t, browser(t, srv), "/", "bad-code", false); got != "/?sso_error=provider" {
		t.Errorf("bad code: %s", got)
	}
	gh.as(3, "ada@example.com", false)
	if got := signInWith(t, browser(t, srv), "/", "good-code", false); got != "/?sso_error=unverified" {
		t.Errorf("unverified email: %s", got)
	}
	// The provider sent the person back with an error (they cancelled).
	b := browser(t, srv)
	res, _ := b.http.Get(srv.URL + "/api/auth/sso/github/callback?error=access_denied&state=x")
	res.Body.Close()
	if got := res.Header.Get("Location"); got != "/?sso_error=cancelled" {
		t.Errorf("cancelled: %s", got)
	}
}
