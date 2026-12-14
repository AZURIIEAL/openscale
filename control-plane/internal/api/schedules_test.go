package api

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/rs/zerolog"

	"github.com/AZURIIEAL/openscale/control-plane/internal/db"
	"github.com/AZURIIEAL/openscale/control-plane/internal/db/dbtest"
	"github.com/AZURIIEAL/openscale/control-plane/internal/metrics"
)

// catalogServer is testServer with the worker's validate job published, so
// pipelines can be saved.
func catalogServer(t *testing.T) (*httptest.Server, *db.DB) {
	t.Helper()
	d, pool := dbtest.NewWithPool(t)
	_, err := pool.Exec(context.Background(),
		`INSERT INTO control_plane.job_definitions (type, label, params_schema)
		 VALUES ('validate', 'Validate', '[{"name":"dataset","type":"dataset","label":"Dataset","required":true},
		                                   {"name":"output","type":"dataset_name","label":"Output","required":true}]')`)
	if err != nil {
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
	return srv, d
}

type pipelineJSON struct {
	Name         string     `json:"name"`
	Schedule     string     `json:"schedule"`
	ScheduleText string     `json:"scheduleText"`
	NextRunAt    *time.Time `json:"nextRunAt"`
}

func TestPipelineSchedulesOverTheAPI(t *testing.T) {
	srv, _ := catalogServer(t)
	owner, orgID := setupOwner(t, srv)
	owner.mustDo(http.StatusCreated, "POST", "/api/projects", map[string]string{"orgId": orgID, "name": "Etl"})
	steps := []map[string]any{{"jobType": "validate", "params": map[string]any{"dataset": "raw", "output": "clean"}}}

	out := owner.mustDo(http.StatusCreated, "POST", "/api/projects/etl/pipelines",
		map[string]any{"name": "nightly", "steps": steps, "schedule": "0 2 * * *"})
	p := decode[pipelineJSON](t, out)
	if p.Schedule != "0 2 * * *" || p.ScheduleText != "every day at 02:00 UTC" || p.NextRunAt == nil {
		t.Fatalf("created = %+v", p)
	}
	if !p.NextRunAt.After(time.Now()) || p.NextRunAt.UTC().Hour() != 2 || p.NextRunAt.Minute() != 0 {
		t.Errorf("next run = %s", p.NextRunAt)
	}

	owner.mustDo(http.StatusBadRequest, "POST", "/api/projects/etl/pipelines",
		map[string]any{"name": "spammy", "steps": steps, "schedule": "* * * * *"})

	out = owner.mustDo(http.StatusOK, "PUT", "/api/projects/etl/pipelines/nightly", map[string]any{"steps": steps, "schedule": ""})
	if p := decode[pipelineJSON](t, out); p.Schedule != "" || p.NextRunAt != nil {
		t.Errorf("unscheduled = %+v", p)
	}
	list := decode[[]pipelineJSON](t, owner.mustDo(http.StatusOK, "GET", "/api/projects/etl/pipelines", nil))
	if len(list) != 1 || list[0].Schedule != "" {
		t.Errorf("list = %+v", list)
	}
}

func TestSchedulerStartsDuePipelines(t *testing.T) {
	srv, d := catalogServer(t)
	owner, orgID := setupOwner(t, srv)
	owner.mustDo(http.StatusCreated, "POST", "/api/projects", map[string]string{"orgId": orgID, "name": "Etl"})
	steps := []map[string]any{{"jobType": "validate", "params": map[string]any{"dataset": "raw", "output": "clean"}}}
	owner.mustDo(http.StatusCreated, "POST", "/api/projects/etl/pipelines", map[string]any{"name": "hourly", "steps": steps, "schedule": "@hourly"})

	orch := NewOrchestrator(d, NewDispatcher(d, nil), zerolog.Nop())
	ctx := context.Background()

	// Not due yet: nothing starts.
	if n := orch.runDueSchedules(ctx, time.Now()); n != 0 {
		t.Fatalf("started %d before the hour", n)
	}
	// An hour on, it is due: one run starts and the next time moves on.
	later := time.Now().Add(time.Hour + time.Minute)
	if n := orch.runDueSchedules(ctx, later); n != 1 {
		t.Fatalf("started %d, want 1", n)
	}
	runs := decode[[]struct {
		PipelineName string `json:"pipelineName"`
	}](t, owner.mustDo(http.StatusOK, "GET", "/api/projects/etl/pipeline-runs", nil))
	if len(runs) != 1 || runs[0].PipelineName != "hourly" {
		t.Fatalf("runs = %+v", runs)
	}
	// Due again while the first run is still going: skipped, not stacked.
	if n := orch.runDueSchedules(ctx, later.Add(time.Hour)); n != 0 {
		t.Errorf("started %d while a run was still going", n)
	}
}
