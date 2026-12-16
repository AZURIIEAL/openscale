package api

import (
	"context"
	"net/http"
	"testing"
	"time"

	"github.com/rs/zerolog"
)

type paramRun struct {
	ID     string            `json:"id"`
	Params map[string]string `json:"params"`
	Steps  []struct {
		Params map[string]any `json:"params"`
	} `json:"steps"`
}

func TestPipelineParameters(t *testing.T) {
	srv, d, _ := graphServer(t)
	owner, orgID := setupOwner(t, srv)
	owner.mustDo(http.StatusCreated, "POST", "/api/projects", map[string]string{"orgId": orgID, "name": "Etl"})
	steps := []map[string]any{{"jobType": "validate", "params": map[string]any{"dataset": "raw_{{params.region}}", "output": "clean_{{params.region}}"}}}
	params := []map[string]any{{"name": "region", "default": "eu", "description": "Which region"}}

	out := owner.mustDo(http.StatusCreated, "POST", "/api/projects/etl/pipelines",
		map[string]any{"name": "by_region", "steps": steps, "parameters": params, "schedule": "@hourly"})
	saved := decode[struct {
		Parameters []struct {
			Name, Default, Description string
		} `json:"parameters"`
	}](t, out)
	if len(saved.Parameters) != 1 || saved.Parameters[0].Default != "eu" || saved.Parameters[0].Description != "Which region" {
		t.Fatalf("saved parameters = %+v", saved.Parameters)
	}

	// A value given at run time lands in every step that uses it.
	first := decode[paramRun](t, owner.mustDo(http.StatusAccepted, "POST", "/api/projects/etl/pipelines/by_region/run",
		map[string]any{"params": map[string]any{"region": "us"}}))
	run := first
	if run.Params["region"] != "us" || run.Steps[0].Params["dataset"] != "raw_us" || run.Steps[0].Params["output"] != "clean_us" {
		t.Fatalf("run = %+v", run)
	}
	// Left out: the default.
	run = decode[paramRun](t, owner.mustDo(http.StatusAccepted, "POST", "/api/projects/etl/pipelines/by_region/run", nil))
	if run.Params["region"] != "eu" || run.Steps[0].Params["output"] != "clean_eu" {
		t.Fatalf("default run = %+v", run)
	}
	owner.mustDo(http.StatusBadRequest, "POST", "/api/projects/etl/pipelines/by_region/run",
		map[string]any{"params": map[string]any{"country": "fr"}})

	// The scheduler uses the defaults.
	for _, id := range []string{first.ID, run.ID} {
		owner.mustDo(http.StatusOK, "POST", "/api/projects/etl/pipeline-runs/"+id+"/cancel", nil)
	}
	orch := NewOrchestrator(d, NewDispatcher(d, nil), zerolog.Nop())
	if n := orch.runDueSchedules(context.Background(), time.Now().Add(time.Hour+time.Minute)); n != 1 {
		t.Fatalf("scheduler started %d runs", n)
	}
	runs := decode[[]paramRun](t, owner.mustDo(http.StatusOK, "GET", "/api/projects/etl/pipeline-runs", nil))
	if runs[0].Params["region"] != "eu" || runs[0].Steps[0].Params["dataset"] != "raw_eu" {
		t.Fatalf("scheduled run = %+v", runs[0])
	}

	// A step can't use a parameter the pipeline doesn't declare, and a
	// default must still make the step valid.
	owner.mustDo(http.StatusBadRequest, "POST", "/api/projects/etl/pipelines",
		map[string]any{"name": "typo", "steps": steps, "parameters": []map[string]any{{"name": "regoin", "default": "eu"}}})
	owner.mustDo(http.StatusBadRequest, "POST", "/api/projects/etl/pipelines",
		map[string]any{"name": "bad_default", "steps": steps, "parameters": []map[string]any{{"name": "region", "default": "has space"}}})
}

func TestRunValuesMustNameParameters(t *testing.T) {
	srv, _, _ := graphServer(t)
	owner, orgID := setupOwner(t, srv)
	owner.mustDo(http.StatusCreated, "POST", "/api/projects", map[string]string{"orgId": orgID, "name": "Etl"})
	steps := []map[string]any{{"jobType": "validate", "params": map[string]any{"dataset": "raw", "output": "clean"}}}
	owner.mustDo(http.StatusCreated, "POST", "/api/projects/etl/pipelines", map[string]any{"name": "plain", "steps": steps})
	// Run-time values only set declared parameters; they no longer replace
	// the first step's params.
	owner.mustDo(http.StatusBadRequest, "POST", "/api/projects/etl/pipelines/plain/run",
		map[string]any{"params": map[string]any{"dataset": "other"}})
	owner.mustDo(http.StatusAccepted, "POST", "/api/projects/etl/pipelines/plain/run", nil)
}
