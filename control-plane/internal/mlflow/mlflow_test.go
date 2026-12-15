package mlflow

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// fakeMLflow answers the few REST endpoints the client uses, the way
// MLflow 3 does (shapes copied from a real server).
type fakeMLflow struct {
	experiments map[string]string // name -> id
	runs        map[string]string // run id -> raw run JSON
	hosts       []string
	searched    []map[string]any
}

func (f *fakeMLflow) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.hosts = append(f.hosts, r.Host)
	w.Header().Set("Content-Type", "application/json")
	switch r.URL.Path {
	case "/api/2.0/mlflow/experiments/get-by-name":
		id, ok := f.experiments[r.URL.Query().Get("experiment_name")]
		if !ok {
			w.WriteHeader(http.StatusNotFound)
			_, _ = io.WriteString(w, `{"error_code":"RESOURCE_DOES_NOT_EXIST","message":"no experiment"}`)
			return
		}
		_, _ = io.WriteString(w, `{"experiment":{"experiment_id":"`+id+`","name":"x","lifecycle_stage":"active"}}`)
	case "/api/2.0/mlflow/runs/search":
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		f.searched = append(f.searched, body)
		ids, _ := body["experiment_ids"].([]any)
		var out []string
		for _, raw := range f.runs {
			var run apiRun
			_ = json.Unmarshal([]byte(raw), &run)
			for _, id := range ids {
				if run.Info.ExperimentID == id.(string) {
					out = append(out, raw)
				}
			}
		}
		_, _ = io.WriteString(w, `{"runs":[`+strings.Join(out, ",")+`]}`)
	case "/api/2.0/mlflow/runs/get":
		raw, ok := f.runs[r.URL.Query().Get("run_id")]
		if !ok {
			w.WriteHeader(http.StatusNotFound)
			_, _ = io.WriteString(w, `{"error_code":"RESOURCE_DOES_NOT_EXIST","message":"no run"}`)
			return
		}
		_, _ = io.WriteString(w, `{"run":`+raw+`}`)
	default:
		http.NotFound(w, r)
	}
}

const penguinRun = `{
  "info": {"run_id": "run1", "experiment_id": "2", "run_name": "classification-penguins-species",
           "status": "FINISHED", "start_time": 1797276788545, "end_time": 1797276798977, "lifecycle_stage": "active"},
  "data": {
    "metrics": [{"key": "accuracy", "value": 0.95, "step": 0}, {"key": "f1_macro", "value": 0.9, "step": 0}],
    "params": [{"key": "dataset", "value": "penguins"}, {"key": "target", "value": "species"}],
    "tags": [{"key": "mlflow.runName", "value": "classification-penguins-species"}]
  },
  "outputs": {"model_outputs": [{"model_id": "m-1", "step": 0}]}
}`

const otherProjectRun = `{
  "info": {"run_id": "run9", "experiment_id": "7", "run_name": "secret", "status": "FINISHED",
           "start_time": 1797276788545, "lifecycle_stage": "active"},
  "data": {}
}`

func newFake(t *testing.T) (*fakeMLflow, *Client) {
	t.Helper()
	f := &fakeMLflow{
		experiments: map[string]string{"openscale/penguins": "2", "openscale/other": "7"},
		runs:        map[string]string{"run1": penguinRun, "run9": otherProjectRun},
	}
	srv := httptest.NewServer(f)
	t.Cleanup(srv.Close)
	return f, NewClient(srv.URL)
}

func TestExperimentNameIsPerProject(t *testing.T) {
	if got := ExperimentName("penguins"); got != "openscale/penguins" {
		t.Fatalf("ExperimentName = %q", got)
	}
}

func TestProjectRunsReadsOnlyTheProjectsExperiment(t *testing.T) {
	f, c := newFake(t)
	runs, err := c.ProjectRuns(context.Background(), "penguins")
	if err != nil {
		t.Fatal(err)
	}
	if len(runs) != 1 {
		t.Fatalf("got %d runs, want 1", len(runs))
	}
	r := runs[0]
	if r.ID != "run1" || r.Name != "classification-penguins-species" || r.Status != "FINISHED" {
		t.Fatalf("run = %+v", r)
	}
	if r.Metrics["accuracy"] != 0.95 || r.Params["target"] != "species" || r.ModelID != "m-1" {
		t.Fatalf("run data = %+v", r)
	}
	if r.StartedAt == nil || r.StartedAt.UnixMilli() != 1797276788545 || r.EndedAt == nil {
		t.Fatalf("times = %v %v", r.StartedAt, r.EndedAt)
	}
	search := f.searched[0]
	if ids := search["experiment_ids"].([]any); len(ids) != 1 || ids[0] != "2" {
		t.Fatalf("searched experiments %v", ids)
	}
	if search["run_view_type"] != "ACTIVE_ONLY" {
		t.Fatalf("run_view_type = %v", search["run_view_type"])
	}
}

func TestProjectWithoutExperimentHasNoRuns(t *testing.T) {
	_, c := newFake(t)
	runs, err := c.ProjectRuns(context.Background(), "fresh")
	if err != nil {
		t.Fatal(err)
	}
	if runs == nil || len(runs) != 0 {
		t.Fatalf("runs = %#v, want empty (not nil)", runs)
	}
}

func TestProjectRunRefusesAnotherProjectsRun(t *testing.T) {
	_, c := newFake(t)
	if _, err := c.ProjectRun(context.Background(), "penguins", "run9"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("other project's run: err = %v, want ErrNotFound", err)
	}
	if _, err := c.ProjectRun(context.Background(), "penguins", "nope"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("missing run: err = %v, want ErrNotFound", err)
	}
	if _, err := c.ProjectRun(context.Background(), "fresh", "run1"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("project without experiment: err = %v, want ErrNotFound", err)
	}
	r, err := c.ProjectRun(context.Background(), "penguins", "run1")
	if err != nil || r.ID != "run1" {
		t.Fatalf("own run: %+v, %v", r, err)
	}
}

// MLflow 3 refuses Host headers it doesn't consider local (DNS-rebinding
// guard), so the client always presents itself as localhost.
func TestClientSendsALocalHostHeader(t *testing.T) {
	f, c := newFake(t)
	if _, err := c.ProjectRuns(context.Background(), "penguins"); err != nil {
		t.Fatal(err)
	}
	for _, h := range f.hosts {
		if h != "localhost:5000" {
			t.Fatalf("Host = %q, want localhost:5000", h)
		}
	}
}

func TestUnreachableServerIsUnavailable(t *testing.T) {
	c := NewClient("http://127.0.0.1:1")
	if _, err := c.ProjectRuns(context.Background(), "penguins"); !errors.Is(err, ErrUnavailable) {
		t.Fatalf("err = %v, want ErrUnavailable", err)
	}
}
