package api

import (
	"context"
	"encoding/json"
	"time"

	"github.com/AZURIIEAL/openscale/control-plane/internal/coderun"
	"github.com/AZURIIEAL/openscale/control-plane/internal/db"
	"github.com/AZURIIEAL/openscale/control-plane/internal/jobs"
	"github.com/AZURIIEAL/openscale/control-plane/internal/redis"
)

// Dispatcher is the one way a job gets queued: insert the row first (so a
// job_id exists even if Redis or the worker is briefly down), then enqueue,
// and mark the row failed if enqueuing fails rather than leave it lying
// about being queued. Shared by the Pipelines "run" endpoint and by the
// dataset handlers, which queue fetch/ingest jobs on the user's behalf.
type Dispatcher struct {
	db    *db.DB
	redis *redis.Client
	// code runs Python and notebook steps; nil when no notebook server is
	// configured.
	code *CodeRunner
}

func NewDispatcher(database *db.DB, redisClient *redis.Client) *Dispatcher {
	return &Dispatcher{db: database, redis: redisClient}
}

// WithCode hands code steps (internal/coderun) to runner instead of the
// worker.
func (d *Dispatcher) WithCode(runner *CodeRunner) *Dispatcher {
	d.code = runner
	return d
}

// Dispatch queues one job for a project. params is the JSON the DB row
// keeps verbatim (for audit fidelity); the Redis copy additionally carries
// job_id and project_id so the worker knows its own run.
func (d *Dispatcher) Dispatch(ctx context.Context, projectID, jobType string, params []byte) (jobs.Run, error) {
	if len(params) == 0 {
		params = []byte("{}")
	}
	run, err := d.db.InsertJobRun(ctx, projectID, jobType, params)
	if err != nil {
		return jobs.Run{}, err
	}
	return d.enqueue(ctx, run, params, nil), nil
}

// DispatchStep queues one step of a running pipeline run, with the run's
// parameter values as run variables. ok is false when nothing was queued:
// the run stopped, or the step already has its job.
func (d *Dispatcher) DispatchStep(ctx context.Context, pipelineRunID string, stepIndex int, jobType string, params []byte, variables map[string]string) (jobs.Run, bool, error) {
	run, ok, err := d.db.InsertStepJobRun(ctx, pipelineRunID, stepIndex, jobType, params)
	if err != nil || !ok {
		return run, ok, err
	}
	if coderun.IsCodeJob(jobType) {
		// The control-plane runs these itself, on the notebook server.
		if d.code == nil {
			return d.failRun(ctx, run, "Python and notebook steps need the notebook server, which isn't configured"), true, nil
		}
		d.code.Start(run, pipelineRunID, variables)
		return run, true, nil
	}
	return d.enqueue(ctx, run, params, variables), true, nil
}

// enqueue puts an inserted run on the Redis stream. variables, if any,
// travel beside the params as run_variables: the worker makes them
// readable as getvariable('name') in rules and SQL.
func (d *Dispatcher) enqueue(ctx context.Context, run jobs.Run, params []byte, variables map[string]string) jobs.Run {
	var paramsMap map[string]any
	if err := json.Unmarshal(params, &paramsMap); err != nil || paramsMap == nil {
		paramsMap = map[string]any{}
	}
	paramsMap["job_id"] = run.ID
	paramsMap["project_id"] = run.ProjectID
	if len(variables) > 0 {
		paramsMap["run_variables"] = variables
	}
	enqueueParams, err := json.Marshal(paramsMap)
	if err != nil {
		return d.failRun(ctx, run, "failed to encode enqueue params: "+err.Error())
	}

	if d.redis == nil {
		return d.failRun(ctx, run, "no job queue is configured")
	}
	if err := d.redis.EnqueueJob(ctx, redis.JobRequest{
		JobID:       run.ID,
		JobType:     run.JobType,
		Params:      enqueueParams,
		SubmittedAt: run.SubmittedAt.Format(time.RFC3339),
	}); err != nil {
		return d.failRun(ctx, run, "failed to enqueue: "+err.Error())
	}
	return run
}

// failRun records an enqueue failure on the already-inserted row and
// returns the run as the caller should report it. The row insert itself
// succeeded, so this is not an error from the caller's point of view: the
// run exists, it just failed immediately.
func (d *Dispatcher) failRun(ctx context.Context, run jobs.Run, msg string) jobs.Run {
	_ = d.db.MarkFailed(ctx, run.ID, msg)
	run.Status = jobs.StatusFailed
	run.Error = &msg
	return run
}
