package api

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/AZURIIEAL/openscale/control-plane/internal/db/dbtest"
	"github.com/AZURIIEAL/openscale/control-plane/internal/metrics"
	"github.com/AZURIIEAL/openscale/control-plane/internal/mlflow"
)

// tinyMLflow knows two experiments, one run each.
func tinyMLflow(t *testing.T) *httptest.Server {
	t.Helper()
	exps := map[string]string{"openscale/sales": "1", "openscale/other": "2"}
	runs := map[string]string{
		"1": `{"info":{"run_id":"r-sales","experiment_id":"1","run_name":"regression-orders-total","status":"FINISHED","start_time":1797276788545,"lifecycle_stage":"active"},"data":{"metrics":[{"key":"r2","value":0.8}],"params":[{"key":"dataset","value":"orders"}]}}`,
		"2": `{"info":{"run_id":"r-other","experiment_id":"2","run_name":"secret","status":"FINISHED","start_time":1797276788545,"lifecycle_stage":"active"},"data":{}}`,
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/api/2.0/mlflow/experiments/get-by-name":
			id, ok := exps[r.URL.Query().Get("experiment_name")]
			if !ok {
				w.WriteHeader(http.StatusNotFound)
				_, _ = io.WriteString(w, `{"error_code":"RESOURCE_DOES_NOT_EXIST"}`)
				return
			}
			_, _ = io.WriteString(w, `{"experiment":{"experiment_id":"`+id+`","lifecycle_stage":"active"}}`)
		case "/api/2.0/mlflow/runs/search":
			var body struct {
				IDs []string `json:"experiment_ids"`
			}
			_ = json.NewDecoder(r.Body).Decode(&body)
			_, _ = io.WriteString(w, `{"runs":[`+runs[body.IDs[0]]+`]}`)
		case "/api/2.0/mlflow/runs/get":
			for _, raw := range runs {
				var run struct {
					Info struct {
						RunID string `json:"run_id"`
					} `json:"info"`
				}
				_ = json.Unmarshal([]byte(raw), &run)
				if run.Info.RunID == r.URL.Query().Get("run_id") {
					_, _ = io.WriteString(w, `{"run":`+raw+`}`)
					return
				}
			}
			w.WriteHeader(http.StatusNotFound)
			_, _ = io.WriteString(w, `{"error_code":"RESOURCE_DOES_NOT_EXIST"}`)
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(srv.Close)
	return srv
}

func mlServer(t *testing.T, ml *mlflow.Client) *httptest.Server {
	t.Helper()
	d := dbtest.New(t)
	srv := httptest.NewServer(NewRouter(Deps{
		DB:             d,
		Metrics:        metrics.New(d),
		FrontendOrigin: "http://localhost:5173",
		Auth:           AuthConfig{SessionTTL: time.Hour, AllowOrgCreation: true},
		MLflow:         ml,
	}))
	t.Cleanup(srv.Close)
	return srv
}

type mlRunJSON struct {
	ID      string             `json:"id"`
	Name    string             `json:"name"`
	Metrics map[string]float64 `json:"metrics"`
	Params  map[string]string  `json:"params"`
}

func TestMLRunsAreTheProjectsOwn(t *testing.T) {
	srv := mlServer(t, mlflow.NewClient(tinyMLflow(t).URL))
	owner, orgID := setupOwner(t, srv)
	owner.mustDo(http.StatusCreated, "POST", "/api/projects", map[string]string{"orgId": orgID, "name": "Sales", "slug": "sales"})
	owner.mustDo(http.StatusCreated, "POST", "/api/projects", map[string]string{"orgId": orgID, "name": "Fresh", "slug": "fresh"})
	orgB := decode[struct {
		ID string `json:"id"`
	}](t, owner.mustDo(http.StatusCreated, "POST", "/api/orgs", map[string]string{"name": "Beta"}))
	owner.mustDo(http.StatusCreated, "POST", "/api/projects", map[string]string{"orgId": orgB.ID, "name": "Other", "slug": "other"})
	viewer := invite(t, srv, owner, orgID, "vic@example.com", "viewer")

	// A viewer reads the project's runs.
	runs := decode[[]mlRunJSON](t, viewer.mustDo(http.StatusOK, "GET", "/api/projects/sales/ml/runs", nil))
	if len(runs) != 1 || runs[0].ID != "r-sales" || runs[0].Metrics["r2"] != 0.8 || runs[0].Params["dataset"] != "orders" {
		t.Fatalf("runs = %+v", runs)
	}
	run := decode[mlRunJSON](t, viewer.mustDo(http.StatusOK, "GET", "/api/projects/sales/ml/runs/r-sales", nil))
	if run.Name != "regression-orders-total" {
		t.Fatalf("run = %+v", run)
	}

	// Never trained: no runs, not an error.
	if got := viewer.mustDo(http.StatusOK, "GET", "/api/projects/fresh/ml/runs", nil); got != "[]\n" {
		t.Fatalf("fresh project runs = %q", got)
	}

	// Another project's run, asked for through this project: not found.
	viewer.mustDo(http.StatusNotFound, "GET", "/api/projects/sales/ml/runs/r-other", nil)
	// A project in an organization the viewer isn't in: not found.
	viewer.mustDo(http.StatusNotFound, "GET", "/api/projects/other/ml/runs", nil)
}

func TestMLRunsWithoutTrackingServer(t *testing.T) {
	srv := mlServer(t, mlflow.NewClient("http://127.0.0.1:1"))
	owner, orgID := setupOwner(t, srv)
	owner.mustDo(http.StatusCreated, "POST", "/api/projects", map[string]string{"orgId": orgID, "name": "Sales", "slug": "sales"})
	owner.mustDo(http.StatusBadGateway, "GET", "/api/projects/sales/ml/runs", nil)
}
