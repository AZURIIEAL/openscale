package api

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
	"time"

	"github.com/AZURIIEAL/openscale/control-plane/internal/datasets"
	"github.com/AZURIIEAL/openscale/control-plane/internal/db/dbtest"
	"github.com/AZURIIEAL/openscale/control-plane/internal/demo"
	"github.com/AZURIIEAL/openscale/control-plane/internal/metrics"
	"github.com/AZURIIEAL/openscale/control-plane/internal/samples"
)

func shippedSamples(t *testing.T) []samples.Sample {
	t.Helper()
	list, err := samples.Load(os.DirFS("../../../samples"))
	if err != nil {
		t.Fatal(err)
	}
	return list
}

func TestStartFromASample(t *testing.T) {
	srv := testServer(t)
	owner, orgID := setupOwner(t, srv)

	list := decode[[]struct {
		Key      string `json:"key"`
		Name     string `json:"name"`
		Datasets int    `json:"datasets"`
	}](t, owner.mustDo(http.StatusOK, "GET", "/api/samples", nil))
	if len(list) < 4 || list[0].Name == "" || list[0].Datasets == 0 {
		t.Fatalf("samples = %+v", list)
	}

	out := owner.mustDo(http.StatusCreated, "POST", "/api/projects/from-sample", map[string]string{"orgId": orgID, "sample": "gapminder"})
	p := decode[struct {
		Slug string `json:"slug"`
	}](t, out)
	if p.Slug != "gapminder" {
		t.Errorf("slug = %q", p.Slug)
	}
	// The sample's slug is taken now; a new name and slug make a second copy.
	owner.mustDo(http.StatusConflict, "POST", "/api/projects/from-sample", map[string]string{"orgId": orgID, "sample": "gapminder"})
	owner.mustDo(http.StatusCreated, "POST", "/api/projects/from-sample", map[string]string{"orgId": orgID, "sample": "gapminder", "name": "Gapminder 2", "slug": "gapminder-2"})
	owner.mustDo(http.StatusNotFound, "POST", "/api/projects/from-sample", map[string]string{"orgId": orgID, "sample": "nope"})

	// Queries and pipelines came along; the fetch couldn't be queued here (no
	// Redis), so the dataset says why instead of waiting forever.
	if got := decode[[]any](t, owner.mustDo(http.StatusOK, "GET", "/api/projects/gapminder/saved-queries", nil)); len(got) == 0 {
		t.Error("sample queries were not imported")
	}
	ds := decode[[]struct {
		Status string `json:"status"`
	}](t, owner.mustDo(http.StatusOK, "GET", "/api/projects/gapminder/datasets", nil))
	if len(ds) != 1 || ds[0].Status != "failed" {
		t.Errorf("datasets = %+v", ds)
	}

	viewer := invite(t, srv, owner, orgID, "val@example.com", "viewer")
	viewer.mustDo(http.StatusForbidden, "POST", "/api/projects/from-sample", map[string]string{"orgId": orgID, "sample": "penguins"})
}

const demoPassword = "demo password 1"

// demoServer is a seeded demo install.
func demoServer(t *testing.T) *httptest.Server {
	t.Helper()
	d := dbtest.New(t)
	plan := demo.DefaultPlan()
	list := shippedSamples(t)
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	seeded, err := SeedDemo(ctx, d, NewDispatcher(d, nil), plan, list, demoPassword)
	if err != nil {
		t.Fatal(err)
	}
	if len(seeded) != 4 {
		t.Fatalf("seeded projects = %d", len(seeded))
	}
	// Seeding again is a no-op: the install already has users.
	again, err := SeedDemo(ctx, d, NewDispatcher(d, nil), plan, list, demoPassword)
	if err != nil || len(again) != 0 {
		t.Fatalf("second seed = %v, %v", again, err)
	}
	srv := httptest.NewServer(NewRouter(Deps{
		DB:             d,
		Metrics:        metrics.New(d),
		FrontendOrigin: "http://localhost:5173",
		Samples:        list,
		Auth: AuthConfig{
			SessionTTL:    time.Hour,
			InfraControls: true,
			Demo:          &DemoConfig{Accounts: plan.Display(), Password: demoPassword},
		},
	}))
	t.Cleanup(srv.Close)
	return srv
}

func login(t *testing.T, srv *httptest.Server, email string) *client {
	c := newClient(t, srv)
	c.mustDo(http.StatusOK, "POST", "/api/auth/login", map[string]string{"email": email, "password": demoPassword})
	return c
}

func TestDemoInstall(t *testing.T) {
	srv := demoServer(t)
	anon := newClient(t, srv)

	st := decode[struct {
		SetupRequired bool `json:"setupRequired"`
		InfraControls bool `json:"infraControls"`
		Demo          *struct {
			Password string `json:"password"`
			Accounts []struct {
				Email string `json:"email"`
				Role  string `json:"role"`
			} `json:"accounts"`
		} `json:"demo"`
	}](t, anon.mustDo(http.StatusOK, "GET", "/api/auth/status", nil))
	if st.SetupRequired || st.Demo == nil || st.Demo.Password != demoPassword || len(st.Demo.Accounts) != 5 || st.Demo.Accounts[0].Role != "owner" {
		t.Fatalf("demo status = %+v", st)
	}
	if st.InfraControls {
		t.Error("a demo never offers container controls")
	}

	type proj struct {
		Slug    string `json:"slug"`
		OrgName string `json:"orgName"`
		Role    string `json:"role"`
	}
	owner := login(t, srv, "owner@acme.example")
	if got := decode[[]proj](t, owner.mustDo(http.StatusOK, "GET", "/api/projects", nil)); len(got) != 4 {
		t.Errorf("owner sees %d projects, want all 4 across both organizations", len(got))
	}
	viewer := login(t, srv, "viewer@acme.example")
	got := decode[[]proj](t, viewer.mustDo(http.StatusOK, "GET", "/api/projects", nil))
	if len(got) != 3 || got[0].Role != "viewer" {
		t.Errorf("viewer's projects = %+v; only Acme's, as a viewer", got)
	}
	viewer.mustDo(http.StatusNotFound, "GET", "/api/projects/penguins", nil)

	// Nobody can lock others out of the shared demo or wipe its data.
	anon.mustDo(http.StatusConflict, "POST", "/api/auth/setup", map[string]string{"email": "x@example.com", "name": "X", "password": "a long password", "orgName": "X"})
	owner.mustDo(http.StatusForbidden, "POST", "/api/auth/password", map[string]string{"currentPassword": demoPassword, "newPassword": "another password"})
	owner.mustDo(http.StatusForbidden, "PATCH", "/api/auth/me", map[string]string{"name": "Mallory"})
	orgs := decode[[]struct {
		ID   string `json:"id"`
		Slug string `json:"slug"`
	}](t, owner.mustDo(http.StatusOK, "GET", "/api/orgs", nil))
	acme := orgs[0].ID
	owner.mustDo(http.StatusForbidden, "POST", "/api/orgs/"+acme+"/invitations", map[string]string{"email": "x@example.com", "role": "viewer"})
	members := decode[[]struct {
		UserID string `json:"userId"`
		Email  string `json:"email"`
	}](t, owner.mustDo(http.StatusOK, "GET", "/api/orgs/"+acme+"/members", nil))
	for _, m := range members {
		if m.Email == "viewer@acme.example" {
			owner.mustDo(http.StatusForbidden, "PATCH", "/api/orgs/"+acme+"/members/"+m.UserID, map[string]string{"role": "admin"})
			owner.mustDo(http.StatusForbidden, "DELETE", "/api/orgs/"+acme+"/members/"+m.UserID, nil)
			owner.mustDo(http.StatusForbidden, "POST", "/api/orgs/"+acme+"/members/"+m.UserID+"/password-reset", nil)
		}
	}
	owner.mustDo(http.StatusForbidden, "POST", "/api/orgs", map[string]string{"name": "Mine"})
	owner.mustDo(http.StatusForbidden, "DELETE", "/api/projects/gapminder", nil)
	owner.mustDo(http.StatusForbidden, "DELETE", "/api/projects/gapminder/datasets/gapminder", nil)
	owner.mustDo(http.StatusForbidden, "DELETE", "/api/projects/gapminder/pipelines/continents", nil)
	owner.mustDo(http.StatusForbidden, "DELETE", "/api/projects/gapminder/jobs/runs", nil)
	owner.mustDo(http.StatusForbidden, "POST", "/api/services/minio/restart", nil)

	// ...but they can still build things: that's the point of a demo.
	owner.mustDo(http.StatusCreated, "POST", "/api/projects", map[string]string{"orgId": acme, "name": "Scratch"})
	owner.mustDo(http.StatusOK, "PUT", "/api/projects/gapminder/saved-queries/mine", map[string]any{"sql": "select 1", "chart": nil})
}

func TestPipelinesWaitForTheirData(t *testing.T) {
	ready := datasets.Dataset{Status: datasets.StatusReady}
	pending := datasets.Dataset{Status: datasets.StatusPending}
	failed := datasets.Dataset{Status: datasets.StatusFailed}
	cases := []struct {
		name string
		in   []datasets.Dataset
		want readiness
	}{
		{"all ready", []datasets.Dataset{ready, ready}, dataReady},
		{"one still fetching", []datasets.Dataset{ready, pending}, dataWaiting},
		{"one failed", []datasets.Dataset{failed, pending}, dataFailed},
		{"nothing yet", nil, dataWaiting},
	}
	for _, c := range cases {
		if got := sourceReadiness(c.in); got != c.want {
			t.Errorf("%s: %v, want %v", c.name, got, c.want)
		}
	}
}
