package api

import (
	"crypto/ed25519"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/AZURIIEAL/openscale/control-plane/internal/db/dbtest"
	"github.com/AZURIIEAL/openscale/control-plane/internal/metrics"
	"github.com/AZURIIEAL/openscale/control-plane/internal/sso"
)

func signupServer(t *testing.T, providers ...sso.Provider) *httptest.Server {
	t.Helper()
	d := dbtest.New(t)
	// A public sign-up install runs on a license with room: unlimited here.
	pub, priv, _ := ed25519.GenerateKey(nil)
	now := time.Now()
	key := signedKey(t, priv, 0, now, now.Add(24*time.Hour))
	srv := httptest.NewServer(NewRouter(Deps{
		DB:             d,
		Metrics:        metrics.New(d),
		FrontendOrigin: "http://localhost:5173",
		Auth: AuthConfig{SessionTTL: time.Hour, AllowSignup: true, SSO: providers,
			License: LicenseConfig{PublicKey: pub, Key: key}},
	}))
	t.Cleanup(srv.Close)
	return srv
}

func signupBody(email string) map[string]string {
	return map[string]string{"email": email, "name": "Cy", "password": "cy password 12", "orgName": "Cy Labs"}
}

func TestSignUpIsOffByDefault(t *testing.T) {
	srv := testServer(t)
	setupOwner(t, srv)
	anon := newClient(t, srv)
	if st := anon.mustDo(http.StatusOK, "GET", "/api/auth/status", nil); !strings.Contains(st, `"signupAllowed":false`) {
		t.Errorf("status = %s", st)
	}
	anon.mustDo(http.StatusNotFound, "POST", "/api/auth/signup", signupBody("cy@example.com"))
}

func TestSignUp(t *testing.T) {
	srv := signupServer(t)
	// Before first-run setup there is nobody to run the install: set it up first.
	newClient(t, srv).mustDo(http.StatusConflict, "POST", "/api/auth/signup", signupBody("cy@example.com"))
	setupOwner(t, srv)

	cy := newClient(t, srv)
	if st := cy.mustDo(http.StatusOK, "GET", "/api/auth/status", nil); !strings.Contains(st, `"signupAllowed":true`) {
		t.Errorf("status = %s", st)
	}
	st := decode[statusBody](t, cy.mustDo(http.StatusCreated, "POST", "/api/auth/signup", signupBody("Cy@Example.com")))
	if st.User == nil || st.User.Email != "cy@example.com" || st.User.IsInstanceAdmin || len(st.Orgs) != 1 || st.Orgs[0].Role != "owner" {
		t.Fatalf("signed up = %+v", st)
	}
	// The session works: they can make a project in their organization.
	cy.mustDo(http.StatusCreated, "POST", "/api/projects", map[string]string{"orgId": st.Orgs[0].ID, "name": "Mine", "slug": "mine"})

	other := newClient(t, srv)
	other.mustDo(http.StatusConflict, "POST", "/api/auth/signup", signupBody("cy@example.com"))
	weak := signupBody("dee@example.com")
	weak["password"] = "short"
	other.mustDo(http.StatusBadRequest, "POST", "/api/auth/signup", weak)
	other.mustDo(http.StatusCreated, "POST", "/api/auth/signup", signupBody("e1@example.com"))
	newClient(t, srv).mustDo(http.StatusCreated, "POST", "/api/auth/signup", signupBody("e2@example.com"))
	// Five attempts an hour from one address.
	newClient(t, srv).mustDo(http.StatusTooManyRequests, "POST", "/api/auth/signup", signupBody("e3@example.com"))
}

func TestSSOSignsUpStrangersWhenSignUpIsOn(t *testing.T) {
	gh := newFakeGitHub(t)
	srv := signupServer(t, gh.provider())
	setupOwner(t, srv)
	gh.as(9, "newcomer@example.com", true)
	b := browser(t, srv)
	if got := signInWith(t, b, "/", "good-code", false); got != "/" {
		t.Fatalf("newcomer lands on %s", got)
	}
	st := decode[statusBody](t, b.mustDo(http.StatusOK, "GET", "/api/auth/status", nil))
	if st.User == nil || st.User.Email != "newcomer@example.com" || len(st.Orgs) != 1 || st.Orgs[0].Role != "owner" {
		t.Fatalf("newcomer = %+v", st)
	}
	// Next time, the same GitHub account finds the same person.
	if got := signInWith(t, browser(t, srv), "/", "good-code", false); got != "/" {
		t.Errorf("second sign-in lands on %s", got)
	}
}
