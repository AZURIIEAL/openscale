package api

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/AZURIIEAL/openscale/control-plane/internal/datasets"
	"github.com/AZURIIEAL/openscale/control-plane/internal/db/dbtest"
	"github.com/AZURIIEAL/openscale/control-plane/internal/metrics"
)

func TestColumnTypes(t *testing.T) {
	d, pool := dbtest.NewWithPool(t)
	srv := httptest.NewServer(NewRouter(Deps{
		DB: d, Metrics: metrics.New(d), FrontendOrigin: "http://localhost:5173", Auth: AuthConfig{SessionTTL: time.Hour},
	}))
	t.Cleanup(srv.Close)
	owner, orgID := setupOwner(t, srv)
	viewer := invite(t, srv, owner, orgID, "vic@example.com", "viewer")
	p := decode[struct {
		ID string `json:"id"`
	}](t, owner.mustDo(http.StatusCreated, "POST", "/api/projects", map[string]string{"orgId": orgID, "name": "Sales", "slug": "sales"}))
	ctx := context.Background()
	add := func(name string, src datasets.Source) {
		t.Helper()
		if _, err := d.CreateDataset(ctx, p.ID, name, "bronze", src); err != nil {
			t.Fatal(err)
		}
	}
	add("orders", datasets.Source{Kind: datasets.SourceURL, URL: "https://example.com/orders.csv"})
	add("clean", datasets.Source{Kind: datasets.SourceDerived, Job: "validate"})
	add("loading", datasets.Source{Kind: datasets.SourceUpload})
	if _, err := pool.Exec(ctx, `UPDATE control_plane.datasets SET columns = '[{"name":"code","type":"DOUBLE"}]',
		status = CASE name WHEN 'loading' THEN 'pending' ELSE 'ready' END`); err != nil {
		t.Fatal(err)
	}

	url := func(name string) string { return "/api/projects/sales/datasets/" + name + "/column-types" }
	text := map[string]any{"types": map[string]string{"code": "VARCHAR"}}
	viewer.mustDo(http.StatusForbidden, "PUT", url("orders"), text)
	owner.mustDo(http.StatusBadRequest, "PUT", url("orders"), map[string]any{})
	owner.mustDo(http.StatusBadRequest, "PUT", url("orders"), map[string]any{"types": map[string]string{"nope": "VARCHAR"}})
	owner.mustDo(http.StatusBadRequest, "PUT", url("orders"), map[string]any{"types": map[string]string{"code": "TEXT[]"}})
	owner.mustDo(http.StatusConflict, "PUT", url("clean"), text)
	owner.mustDo(http.StatusConflict, "PUT", url("loading"), text)
	owner.mustDo(http.StatusNotFound, "PUT", url("missing"), text)

	out := decode[struct {
		Dataset datasets.Dataset `json:"dataset"`
		Run     struct {
			JobType string `json:"jobType"`
		} `json:"run"`
	}](t, owner.mustDo(http.StatusAccepted, "PUT", url("orders"), text))
	if out.Dataset.ColumnTypes["code"] != "VARCHAR" || out.Run.JobType != jobDatasetIngest {
		t.Fatalf("%+v", out)
	}

	// The choice travels with the project's file, so a copy reads the same.
	file := decode[map[string]any](t, owner.mustDo(http.StatusOK, "GET", "/api/projects/sales/export", nil))
	if got := file["datasets"].([]any)[0].(map[string]any)["columnTypes"]; got.(map[string]any)["code"] != "VARCHAR" {
		t.Fatalf("exported %v", got)
	}
	copied := decode[struct {
		ID string `json:"id"`
	}](t, func() string {
		file["project"].(map[string]any)["slug"] = "copy"
		code, body := owner.do("POST", "/api/projects/import?orgId="+orgID, file)
		if code != http.StatusCreated {
			t.Fatalf("import: %d %s", code, body)
		}
		return body
	}())
	if ds, err := d.GetDataset(ctx, copied.ID, "orders"); err != nil || ds.ColumnTypes["code"] != "VARCHAR" {
		t.Fatalf("imported %+v %v", ds.ColumnTypes, err)
	}
}
