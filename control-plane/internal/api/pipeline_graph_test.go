package api

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/rs/zerolog"

	"github.com/AZURIIEAL/openscale/control-plane/internal/db"
	"github.com/AZURIIEAL/openscale/control-plane/internal/db/dbtest"
	"github.com/AZURIIEAL/openscale/control-plane/internal/metrics"
)

// graphServer is catalogServer that also hands back the pool, so a test
// can play the worker by setting job statuses.
func graphServer(t *testing.T) (*httptest.Server, *db.DB, *pgxpool.Pool) {
	t.Helper()
	d, pool := dbtest.NewWithPool(t)
	if _, err := pool.Exec(context.Background(),
		`INSERT INTO control_plane.job_definitions (type, label, params_schema)
		 VALUES ('validate', 'Validate', '[{"name":"dataset","type":"dataset","label":"Dataset","required":true},
		                                   {"name":"output","type":"dataset_name","label":"Output","required":true}]')`); err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(NewRouter(Deps{
		DB:             d,
		Metrics:        metrics.New(d),
		FrontendOrigin: "http://localhost:5173",
		Orchestrator:   NewOrchestrator(d, NewDispatcher(d, nil), zerolog.Nop()),
		Auth:           AuthConfig{SessionTTL: time.Hour},
	}))
	t.Cleanup(srv.Close)
	return srv, d, pool
}

func diamondSteps() []map[string]any {
	step := func(id, out string, deps ...string) map[string]any {
		if deps == nil {
			deps = []string{}
		}
		return map[string]any{"id": id, "jobType": "validate", "dependsOn": deps,
			"params": map[string]any{"dataset": "raw", "output": out}}
	}
	return []map[string]any{step("load", "a"), step("left", "b", "load"), step("right", "c", "load"), step("join", "d", "left", "right")}
}

type runState struct {
	ID          string `json:"id"`
	Status      string `json:"status"`
	CurrentStep int    `json:"currentStep"`
	Error       string `json:"error"`
	Jobs        []struct {
		StepIndex int `json:"stepIndex"`
	} `json:"jobs"`
}

func queuedSteps(r runState) []int {
	out := []int{}
	for _, j := range r.Jobs {
		out = append(out, j.StepIndex)
	}
	return out
}

func TestOrchestratorRunsAGraph(t *testing.T) {
	for _, tc := range []struct {
		name       string
		failRight  bool
		wantStatus string
	}{{"all succeed", false, "succeeded"}, {"a branch fails", true, "failed"}} {
		t.Run(tc.name, func(t *testing.T) {
			srv, d, pool := graphServer(t)
			owner, orgID := setupOwner(t, srv)
			owner.mustDo(http.StatusCreated, "POST", "/api/projects", map[string]string{"orgId": orgID, "name": "Etl"})
			owner.mustDo(http.StatusCreated, "POST", "/api/projects/etl/pipelines", map[string]any{"name": "diamond", "steps": diamondSteps()})
			run := decode[runState](t, owner.mustDo(http.StatusAccepted, "POST", "/api/projects/etl/pipelines/diamond/run", nil))

			orch := NewOrchestrator(d, NewDispatcher(d, nil), zerolog.Nop())
			ctx := context.Background()
			get := func() runState {
				return decode[runState](t, owner.mustDo(http.StatusOK, "GET", "/api/projects/etl/pipeline-runs/"+run.ID, nil))
			}
			// Without a queue the dispatcher fails each job at once; play
			// the worker by setting the status a step should have.
			set := func(step int, status string) {
				t.Helper()
				if _, err := pool.Exec(ctx, `UPDATE control_plane.job_runs SET status = $3
					WHERE pipeline_run_id = $1::uuid AND step_index = $2`, run.ID, step, status); err != nil {
					t.Fatal(err)
				}
			}

			orch.reconcile(ctx)
			if got := queuedSteps(get()); len(got) != 1 || got[0] != 0 {
				t.Fatalf("first pass queued %v, want only the root", got)
			}
			set(0, "succeeded")
			orch.reconcile(ctx)
			if got := queuedSteps(get()); len(got) != 3 {
				t.Fatalf("second pass queued %v, want both branches", got)
			}
			if tc.failRight {
				set(1, "running")
				set(2, "failed")
				orch.reconcile(ctx)
				if r := get(); r.Status != "running" || len(r.Jobs) != 3 {
					t.Fatalf("with a branch still going the run should wait: %+v", r)
				}
				set(1, "succeeded")
				orch.reconcile(ctx)
				r := get()
				if r.Status != tc.wantStatus || len(r.Jobs) != 3 || r.Error != "step 3 (validate) failed" {
					t.Fatalf("after the failure: %+v", r)
				}
				return
			}
			set(1, "succeeded")
			set(2, "partial")
			orch.reconcile(ctx)
			if got := queuedSteps(get()); len(got) != 4 {
				t.Fatalf("third pass queued %v, want the join", got)
			}
			set(3, "succeeded")
			orch.reconcile(ctx)
			if r := get(); r.Status != tc.wantStatus || r.CurrentStep != 4 || r.Error != "" {
				t.Fatalf("finished run: %+v", r)
			}
		})
	}
}

func TestRunParamsKeepTheFirstStepsPlace(t *testing.T) {
	srv, _, _ := graphServer(t)
	owner, orgID := setupOwner(t, srv)
	owner.mustDo(http.StatusCreated, "POST", "/api/projects", map[string]string{"orgId": orgID, "name": "Etl"})
	owner.mustDo(http.StatusCreated, "POST", "/api/projects/etl/pipelines", map[string]any{"name": "diamond", "steps": diamondSteps()})
	out := owner.mustDo(http.StatusAccepted, "POST", "/api/projects/etl/pipelines/diamond/run",
		map[string]any{"params": map[string]any{"dataset": "other", "output": "a"}})
	run := decode[struct {
		Steps []struct {
			ID        string   `json:"id"`
			DependsOn []string `json:"dependsOn"`
		} `json:"steps"`
	}](t, out)
	if run.Steps[0].ID != "load" || run.Steps[1].DependsOn[0] != "load" {
		t.Fatalf("steps = %+v", run.Steps)
	}
}
