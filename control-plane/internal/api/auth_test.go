package api

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/AZURIIEAL/openscale/control-plane/internal/db"
	"github.com/AZURIIEAL/openscale/control-plane/internal/db/dbtest"
	"github.com/AZURIIEAL/openscale/control-plane/internal/metrics"
)

// testServer runs the real router over a throwaway database. Only the
// database is real: routes that need Redis, Kafka, MinIO, Docker or the
// query engine are not exercised here.
func testServer(t *testing.T) *httptest.Server {
	t.Helper()
	_, srv := testServerDB(t)
	return srv
}

// testServerDB is testServer plus its database, for rows only jobs write.
func testServerDB(t *testing.T) (*db.DB, *httptest.Server) {
	t.Helper()
	d := dbtest.New(t)
	srv := httptest.NewServer(NewRouter(Deps{
		DB:             d,
		Metrics:        metrics.New(d),
		FrontendOrigin: "http://localhost:5173",
		MaxUploadBytes: 1 << 20,
		Samples:        shippedSamples(t),
		Auth: AuthConfig{
			SessionTTL:       time.Hour,
			InfraControls:    true,
			AllowOrgCreation: true,
		},
	}))
	t.Cleanup(srv.Close)
	return d, srv
}

// client is one browser: its own cookie jar.
type client struct {
	t      *testing.T
	base   string
	http   *http.Client
	bearer string
}

func newClient(t *testing.T, srv *httptest.Server) *client {
	jar, _ := cookiejar.New(nil)
	return &client{t: t, base: srv.URL, http: &http.Client{Jar: jar}}
}

func (c *client) do(method, path string, body any, headers ...string) (int, string) {
	c.t.Helper()
	var rd io.Reader
	if body != nil {
		raw, _ := json.Marshal(body)
		rd = bytes.NewReader(raw)
	}
	req, _ := http.NewRequest(method, c.base+path, rd)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if c.bearer != "" {
		req.Header.Set("Authorization", "Bearer "+c.bearer)
	}
	for i := 0; i+1 < len(headers); i += 2 {
		req.Header.Set(headers[i], headers[i+1])
	}
	res, err := c.http.Do(req)
	if err != nil {
		c.t.Fatalf("%s %s: %v", method, path, err)
	}
	defer res.Body.Close()
	out, _ := io.ReadAll(res.Body)
	return res.StatusCode, string(out)
}

func (c *client) mustDo(want int, method, path string, body any) string {
	c.t.Helper()
	code, out := c.do(method, path, body)
	if code != want {
		c.t.Fatalf("%s %s: status %d, want %d (%s)", method, path, code, want, strings.TrimSpace(out))
	}
	return out
}

func decode[T any](t *testing.T, raw string) T {
	t.Helper()
	var v T
	if err := json.Unmarshal([]byte(raw), &v); err != nil {
		t.Fatalf("decode %q: %v", raw, err)
	}
	return v
}

type statusBody struct {
	SetupRequired bool `json:"setupRequired"`
	User          *struct {
		Email           string `json:"email"`
		IsInstanceAdmin bool   `json:"isInstanceAdmin"`
	} `json:"user"`
	Orgs []struct {
		ID   string `json:"id"`
		Slug string `json:"slug"`
		Role string `json:"role"`
	} `json:"orgs"`
}

const ownerPassword = "owner password 1"

// setupOwner runs first-run setup and returns the owner's client and org id.
func setupOwner(t *testing.T, srv *httptest.Server) (*client, string) {
	t.Helper()
	owner := newClient(t, srv)
	out := owner.mustDo(http.StatusCreated, "POST", "/api/auth/setup", map[string]string{
		"email": "ada@example.com", "name": "Ada", "password": ownerPassword, "orgName": "Acme",
	})
	st := decode[statusBody](t, out)
	if len(st.Orgs) != 1 {
		t.Fatalf("setup orgs = %+v", st.Orgs)
	}
	return owner, st.Orgs[0].ID
}

// invite makes a member through the real invitation flow and returns them
// signed in.
func invite(t *testing.T, srv *httptest.Server, admin *client, orgID, email, role string) *client {
	t.Helper()
	out := admin.mustDo(http.StatusCreated, "POST", "/api/orgs/"+orgID+"/invitations", map[string]string{"email": email, "role": role})
	inv := decode[struct {
		Token string `json:"token"`
	}](t, out)
	member := newClient(t, srv)
	member.mustDo(http.StatusOK, "POST", "/api/auth/invitations/"+inv.Token+"/accept", map[string]string{
		"name": email, "password": "member password 1",
	})
	return member
}

func TestSetupLoginLogout(t *testing.T) {
	srv := testServer(t)
	anon := newClient(t, srv)

	st := decode[statusBody](t, anon.mustDo(http.StatusOK, "GET", "/api/auth/status", nil))
	if !st.SetupRequired || st.User != nil {
		t.Fatalf("fresh install status = %+v", st)
	}
	anon.mustDo(http.StatusUnauthorized, "GET", "/api/projects", nil)

	owner, _ := setupOwner(t, srv)
	st = decode[statusBody](t, owner.mustDo(http.StatusOK, "GET", "/api/auth/status", nil))
	if st.SetupRequired || st.User == nil || st.User.Email != "ada@example.com" || !st.User.IsInstanceAdmin || st.Orgs[0].Role != "owner" {
		t.Fatalf("after setup status = %+v", st)
	}
	owner.mustDo(http.StatusOK, "GET", "/api/projects", nil)

	// Setup only ever runs once.
	anon.mustDo(http.StatusConflict, "POST", "/api/auth/setup", map[string]string{
		"email": "eve@example.com", "name": "Eve", "password": "another password", "orgName": "Evil",
	})

	owner.mustDo(http.StatusNoContent, "POST", "/api/auth/logout", nil)
	owner.mustDo(http.StatusUnauthorized, "GET", "/api/projects", nil)

	owner.mustDo(http.StatusUnauthorized, "POST", "/api/auth/login", map[string]string{"email": "ada@example.com", "password": "wrong password"})
	owner.mustDo(http.StatusUnauthorized, "POST", "/api/auth/login", map[string]string{"email": "nobody@example.com", "password": ownerPassword})
	owner.mustDo(http.StatusOK, "POST", "/api/auth/login", map[string]string{"email": "ADA@example.com", "password": ownerPassword})
	owner.mustDo(http.StatusOK, "GET", "/api/projects", nil)
}

func TestSetupRejectsWeakInput(t *testing.T) {
	srv := testServer(t)
	anon := newClient(t, srv)
	anon.mustDo(http.StatusBadRequest, "POST", "/api/auth/setup", map[string]string{
		"email": "ada@example.com", "name": "Ada", "password": "short", "orgName": "Acme",
	})
	anon.mustDo(http.StatusBadRequest, "POST", "/api/auth/setup", map[string]string{
		"email": "not-an-email", "name": "Ada", "password": ownerPassword, "orgName": "Acme",
	})
}

func TestRolesDecideWhatMembersMayDo(t *testing.T) {
	srv := testServer(t)
	owner, orgID := setupOwner(t, srv)
	owner.mustDo(http.StatusCreated, "POST", "/api/projects", map[string]string{"orgId": orgID, "name": "Sales"})

	viewer := invite(t, srv, owner, orgID, "val@example.com", "viewer")
	editor := invite(t, srv, owner, orgID, "ed@example.com", "editor")
	outsider := newClient(t, srv)
	outsiderOrg := decode[statusBody](t, outsider.mustDo(http.StatusOK, "GET", "/api/auth/status", nil))
	_ = outsiderOrg

	query := map[string]any{"sql": "select 1 as n", "chart": nil}

	// Viewers read.
	projects := decode[[]struct {
		Slug string `json:"slug"`
		Role string `json:"role"`
	}](t, viewer.mustDo(http.StatusOK, "GET", "/api/projects", nil))
	if len(projects) != 1 || projects[0].Slug != "sales" || projects[0].Role != "viewer" {
		t.Fatalf("viewer's projects = %+v", projects)
	}
	viewer.mustDo(http.StatusOK, "GET", "/api/projects/sales", nil)
	viewer.mustDo(http.StatusOK, "GET", "/api/projects/sales/saved-queries", nil)
	// ...but don't write.
	viewer.mustDo(http.StatusForbidden, "PUT", "/api/projects/sales/saved-queries/top", query)
	viewer.mustDo(http.StatusForbidden, "POST", "/api/projects", map[string]string{"orgId": orgID, "name": "Nope"})
	viewer.mustDo(http.StatusForbidden, "POST", "/api/orgs/"+orgID+"/invitations", map[string]string{"email": "x@example.com", "role": "viewer"})

	// Editors write, but don't archive projects or manage members.
	editor.mustDo(http.StatusOK, "PUT", "/api/projects/sales/saved-queries/top", query)
	editor.mustDo(http.StatusForbidden, "DELETE", "/api/projects/sales", nil)
	editor.mustDo(http.StatusForbidden, "POST", "/api/orgs/"+orgID+"/invitations", map[string]string{"email": "x@example.com", "role": "viewer"})

	// Outsiders can't tell the project exists.
	outsider.mustDo(http.StatusUnauthorized, "GET", "/api/projects/sales", nil)
	stranger := invite(t, srv, owner, orgID, "temp@example.com", "viewer")
	members := decode[[]struct {
		UserID string `json:"userId"`
		Email  string `json:"email"`
	}](t, owner.mustDo(http.StatusOK, "GET", "/api/orgs/"+orgID+"/members", nil))
	for _, m := range members {
		if m.Email == "temp@example.com" {
			owner.mustDo(http.StatusNoContent, "DELETE", "/api/orgs/"+orgID+"/members/"+m.UserID, nil)
		}
	}
	stranger.mustDo(http.StatusNotFound, "GET", "/api/projects/sales", nil)
	if got := decode[[]any](t, stranger.mustDo(http.StatusOK, "GET", "/api/projects", nil)); len(got) != 0 {
		t.Errorf("a removed member sees no projects, got %d", len(got))
	}

	// Owners archive.
	owner.mustDo(http.StatusNoContent, "DELETE", "/api/projects/sales", nil)
}

func TestAdminsCannotTouchOwners(t *testing.T) {
	srv := testServer(t)
	owner, orgID := setupOwner(t, srv)
	admin := invite(t, srv, owner, orgID, "adm@example.com", "admin")

	admin.mustDo(http.StatusForbidden, "POST", "/api/orgs/"+orgID+"/invitations", map[string]string{"email": "boss@example.com", "role": "owner"})
	members := decode[[]struct {
		UserID string `json:"userId"`
		Role   string `json:"role"`
	}](t, admin.mustDo(http.StatusOK, "GET", "/api/orgs/"+orgID+"/members", nil))
	for _, m := range members {
		if m.Role == "owner" {
			admin.mustDo(http.StatusForbidden, "PATCH", "/api/orgs/"+orgID+"/members/"+m.UserID, map[string]string{"role": "viewer"})
			admin.mustDo(http.StatusForbidden, "DELETE", "/api/orgs/"+orgID+"/members/"+m.UserID, nil)
			// The last owner can't demote themselves either.
			owner.mustDo(http.StatusConflict, "PATCH", "/api/orgs/"+orgID+"/members/"+m.UserID, map[string]string{"role": "admin"})
		}
	}
	admin.mustDo(http.StatusCreated, "POST", "/api/orgs/"+orgID+"/invitations", map[string]string{"email": "new@example.com", "role": "editor"})
}

func TestCrossSiteWritesAreRefused(t *testing.T) {
	srv := testServer(t)
	owner, orgID := setupOwner(t, srv)
	code, _ := owner.do("POST", "/api/projects", map[string]string{"orgId": orgID, "name": "Sales"}, "Origin", "https://evil.example")
	if code != http.StatusForbidden {
		t.Errorf("cookie write from another origin: status %d, want 403", code)
	}
	code, _ = owner.do("POST", "/api/projects", map[string]string{"orgId": orgID, "name": "Sales"}, "Origin", "http://localhost:5173")
	if code != http.StatusCreated {
		t.Errorf("write from the frontend origin: status %d, want 201", code)
	}
}

func TestAPITokens(t *testing.T) {
	srv := testServer(t)
	owner, orgID := setupOwner(t, srv)
	out := owner.mustDo(http.StatusCreated, "POST", "/api/auth/tokens", map[string]string{"name": "ci"})
	tok := decode[struct {
		ID    string `json:"id"`
		Token string `json:"token"`
	}](t, out)
	if !strings.HasPrefix(tok.Token, "osk_") {
		t.Fatalf("token = %q", tok.Token)
	}

	bot := newClient(t, srv)
	bot.bearer = tok.Token
	bot.mustDo(http.StatusOK, "GET", "/api/projects", nil)
	// Bearer requests aren't cookie-borne, so no origin check applies.
	code, _ := bot.do("POST", "/api/projects", map[string]string{"orgId": orgID, "name": "Bot"}, "Origin", "https://elsewhere.example")
	if code != http.StatusCreated {
		t.Errorf("bearer write: status %d, want 201", code)
	}

	owner.mustDo(http.StatusNoContent, "DELETE", "/api/auth/tokens/"+tok.ID, nil)
	bot.mustDo(http.StatusUnauthorized, "GET", "/api/projects", nil)
}

func TestPasswordResetLink(t *testing.T) {
	srv := testServer(t)
	owner, orgID := setupOwner(t, srv)
	member := invite(t, srv, owner, orgID, "val@example.com", "viewer")
	members := decode[[]struct {
		UserID string `json:"userId"`
		Email  string `json:"email"`
	}](t, owner.mustDo(http.StatusOK, "GET", "/api/orgs/"+orgID+"/members", nil))
	var id string
	for _, m := range members {
		if m.Email == "val@example.com" {
			id = m.UserID
		}
	}
	out := owner.mustDo(http.StatusCreated, "POST", "/api/orgs/"+orgID+"/members/"+id+"/password-reset", nil)
	reset := decode[struct {
		Token string `json:"token"`
	}](t, out)

	anon := newClient(t, srv)
	anon.mustDo(http.StatusNoContent, "POST", "/api/auth/password-resets/"+reset.Token, map[string]string{"password": "brand new password"})
	member.mustDo(http.StatusUnauthorized, "GET", "/api/projects", nil) // signed out everywhere
	anon.mustDo(http.StatusOK, "POST", "/api/auth/login", map[string]string{"email": "val@example.com", "password": "brand new password"})
	anon.mustDo(http.StatusNotFound, "POST", "/api/auth/password-resets/"+reset.Token, map[string]string{"password": "again and again"})
}

func TestForwardAuthCheck(t *testing.T) {
	srv := testServer(t)
	anon := newClient(t, srv)
	anon.mustDo(http.StatusUnauthorized, "GET", "/api/auth/check?resource=mlflow", nil)

	owner, orgID := setupOwner(t, srv)
	viewer := invite(t, srv, owner, orgID, "val@example.com", "viewer")
	owner.mustDo(http.StatusOK, "GET", "/api/auth/check?resource=jupyter", nil)
	viewer.mustDo(http.StatusForbidden, "GET", "/api/auth/check?resource=jupyter", nil)
	// MLflow holds every project's runs and has no accounts of its own.
	owner.mustDo(http.StatusOK, "GET", "/api/auth/check?resource=mlflow", nil)
	viewer.mustDo(http.StatusForbidden, "GET", "/api/auth/check?resource=mlflow", nil)
	viewer.mustDo(http.StatusOK, "GET", "/api/auth/check?resource=grafana", nil)
	viewer.mustDo(http.StatusBadRequest, "GET", "/api/auth/check?resource=nope", nil)
}

func TestInfrastructureNeedsAnInstanceAdmin(t *testing.T) {
	srv := testServer(t)
	owner, orgID := setupOwner(t, srv)
	viewer := invite(t, srv, owner, orgID, "val@example.com", "viewer")
	viewer.mustDo(http.StatusForbidden, "POST", "/api/services/minio/restart", nil)
}

func TestLoginIsRateLimited(t *testing.T) {
	srv := testServer(t)
	setupOwner(t, srv)
	anon := newClient(t, srv)
	for i := 0; i < 5; i++ {
		anon.mustDo(http.StatusUnauthorized, "POST", "/api/auth/login", map[string]string{"email": "ada@example.com", "password": "wrong password"})
	}
	anon.mustDo(http.StatusTooManyRequests, "POST", "/api/auth/login", map[string]string{"email": "ada@example.com", "password": ownerPassword})
}
