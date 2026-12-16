package db

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/AZURIIEAL/openscale/control-plane/internal/jobs"
	"github.com/AZURIIEAL/openscale/control-plane/internal/pipelines"
)

const pipelineColumns = `id::text, project_id::text, name, description, steps, parameters, coalesce(schedule, ''), next_run_at, coalesce(saved_by::text, ''), created_at, updated_at`

// PipelineSchedule is a pipeline's schedule as stored: the cron expression
// ("" for none) and the next run time it gives.
type PipelineSchedule struct {
	Expr      string
	NextRunAt *time.Time
}

func scanPipeline(row pgx.Row) (pipelines.Pipeline, error) {
	var p pipelines.Pipeline
	var steps, params []byte
	if err := row.Scan(&p.ID, &p.ProjectID, &p.Name, &p.Description, &steps, &params, &p.Schedule, &p.NextRunAt, &p.SavedBy, &p.CreatedAt, &p.UpdatedAt); err != nil {
		return p, err
	}
	if err := json.Unmarshal(params, &p.Parameters); err != nil {
		return p, fmt.Errorf("db: pipeline %s: bad parameters json: %w", p.ID, err)
	}
	if err := json.Unmarshal(steps, &p.Steps); err != nil {
		return p, fmt.Errorf("db: pipeline %s: bad steps json: %w", p.ID, err)
	}
	// Pipelines saved before steps had ids and dependencies are chains.
	p.Steps = pipelines.Normalize(p.Steps)
	return p, nil
}

func notFound(err error, what string) error {
	if errors.Is(err, pgx.ErrNoRows) {
		return fmt.Errorf("db: %s: %w", what, ErrNotFound)
	}
	return fmt.Errorf("db: %s: %w", what, err)
}

// ListPipelines returns a project's pipelines by name.
func (d *DB) ListPipelines(ctx context.Context, projectID string) ([]pipelines.Pipeline, error) {
	rows, err := d.pool.Query(ctx,
		`SELECT `+pipelineColumns+` FROM control_plane.pipelines WHERE project_id = $1::uuid ORDER BY name`, projectID)
	if err != nil {
		return nil, fmt.Errorf("db: list pipelines: %w", err)
	}
	defer rows.Close()
	out := []pipelines.Pipeline{}
	for rows.Next() {
		p, err := scanPipeline(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

// GetPipeline fetches one pipeline by name.
func (d *DB) GetPipeline(ctx context.Context, projectID, name string) (pipelines.Pipeline, error) {
	p, err := scanPipeline(d.pool.QueryRow(ctx,
		`SELECT `+pipelineColumns+` FROM control_plane.pipelines WHERE project_id = $1::uuid AND name = $2`, projectID, name))
	if err != nil {
		return p, notFound(err, "pipeline "+name)
	}
	return p, nil
}

// CreatePipeline inserts a pipeline; a taken name is ErrConflict.
func (d *DB) CreatePipeline(ctx context.Context, projectID string, def PipelineDef, sched PipelineSchedule) (pipelines.Pipeline, error) {
	stepsJSON, paramsJSON, err := def.marshal()
	if err != nil {
		return pipelines.Pipeline{}, err
	}
	name := def.Name
	p, err := scanPipeline(d.pool.QueryRow(ctx,
		`INSERT INTO control_plane.pipelines (project_id, name, description, steps, parameters, schedule, next_run_at, saved_by)
		 VALUES ($1::uuid, $2, $3, $4::jsonb, $5::jsonb, NULLIF($6, ''), $7, NULLIF($8, '')::uuid) RETURNING `+pipelineColumns,
		projectID, name, def.Description, stepsJSON, paramsJSON, sched.Expr, sched.NextRunAt, def.SavedBy))
	if err != nil {
		if isUniqueViolation(err) {
			return p, fmt.Errorf("db: create pipeline: name %q: %w", name, ErrConflict)
		}
		return p, fmt.Errorf("db: create pipeline: %w", err)
	}
	return p, nil
}

// PipelineDef is what a person defines of a pipeline: everything but its
// schedule's next run time and bookkeeping.
type PipelineDef struct {
	Name        string
	Description string
	Steps       []pipelines.Step
	Parameters  []pipelines.Parameter
	// SavedBy is the user saving it; its code steps run as them.
	SavedBy string
}

func (def PipelineDef) marshal() (steps, params []byte, err error) {
	if steps, err = json.Marshal(def.Steps); err != nil {
		return nil, nil, err
	}
	if def.Parameters == nil {
		def.Parameters = []pipelines.Parameter{}
	}
	params, err = json.Marshal(def.Parameters)
	return steps, params, err
}

// UpdatePipeline replaces a pipeline's description, steps, parameters and
// schedule (def.Name picks the pipeline). Runs already going keep the
// steps they started with.
func (d *DB) UpdatePipeline(ctx context.Context, projectID string, def PipelineDef, sched PipelineSchedule) (pipelines.Pipeline, error) {
	stepsJSON, paramsJSON, err := def.marshal()
	if err != nil {
		return pipelines.Pipeline{}, err
	}
	name := def.Name
	p, err := scanPipeline(d.pool.QueryRow(ctx,
		`UPDATE control_plane.pipelines
		    SET description = $3, steps = $4::jsonb, parameters = $5::jsonb, schedule = NULLIF($6, ''), next_run_at = $7,
		        saved_by = NULLIF($8, '')::uuid, updated_at = now()
		  WHERE project_id = $1::uuid AND name = $2 RETURNING `+pipelineColumns,
		projectID, name, def.Description, stepsJSON, paramsJSON, sched.Expr, sched.NextRunAt, def.SavedBy))
	if err != nil {
		return p, notFound(err, "pipeline "+name)
	}
	return p, nil
}

// DeletePipeline removes a pipeline. Its runs stay, unlinked.
func (d *DB) DeletePipeline(ctx context.Context, projectID, name string) error {
	tag, err := d.pool.Exec(ctx,
		`DELETE FROM control_plane.pipelines WHERE project_id = $1::uuid AND name = $2`, projectID, name)
	if err != nil {
		return fmt.Errorf("db: delete pipeline: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return fmt.Errorf("db: pipeline %s: %w", name, ErrNotFound)
	}
	return nil
}

// pipelineRunColumns reads a run from alias r, with its step jobs.
const pipelineRunColumns = `r.id::text, r.project_id::text, r.pipeline_id::text, r.pipeline_name, r.steps, r.params, r.status,
	r.current_step, r.error, r.submitted_at, r.finished_at,
	COALESCE((SELECT json_agg(json_build_object('stepIndex', j.step_index, 'runId', j.id::text, 'status', j.status)
	                          ORDER BY j.step_index)
	            FROM control_plane.job_runs j WHERE j.pipeline_run_id = r.id), '[]'::json)`

func scanPipelineRun(row pgx.Row) (pipelines.Run, error) {
	var r pipelines.Run
	var steps, params, stepJobs []byte
	err := row.Scan(&r.ID, &r.ProjectID, &r.PipelineID, &r.PipelineName, &steps, &params, &r.Status,
		&r.CurrentStep, &r.Error, &r.SubmittedAt, &r.FinishedAt, &stepJobs)
	if err != nil {
		return r, err
	}
	if err := json.Unmarshal(steps, &r.Steps); err != nil {
		return r, fmt.Errorf("db: pipeline run %s: bad steps json: %w", r.ID, err)
	}
	r.Steps = pipelines.Normalize(r.Steps)
	if err := json.Unmarshal(params, &r.Params); err != nil {
		return r, fmt.Errorf("db: pipeline run %s: bad params json: %w", r.ID, err)
	}
	if err := json.Unmarshal(stepJobs, &r.Jobs); err != nil {
		return r, fmt.Errorf("db: pipeline run %s: bad jobs json: %w", r.ID, err)
	}
	return r, nil
}

func (d *DB) queryPipelineRuns(ctx context.Context, where string, args ...any) ([]pipelines.Run, error) {
	rows, err := d.pool.Query(ctx,
		`SELECT `+pipelineRunColumns+` FROM control_plane.pipeline_runs r WHERE `+where, args...)
	if err != nil {
		return nil, fmt.Errorf("db: list pipeline runs: %w", err)
	}
	defer rows.Close()
	out := []pipelines.Run{}
	for rows.Next() {
		r, err := scanPipelineRun(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// StartPipelineRun records a new running run of p with the given steps
// (parameters already substituted) and the parameter values used; the
// orchestrator queues its first jobs.
func (d *DB) StartPipelineRun(ctx context.Context, p pipelines.Pipeline, steps []pipelines.Step, params map[string]string) (pipelines.Run, error) {
	stepsJSON, err := json.Marshal(steps)
	if err != nil {
		return pipelines.Run{}, err
	}
	if params == nil {
		params = map[string]string{}
	}
	paramsJSON, err := json.Marshal(params)
	if err != nil {
		return pipelines.Run{}, err
	}
	r, err := scanPipelineRun(d.pool.QueryRow(ctx,
		`WITH r AS (
		   INSERT INTO control_plane.pipeline_runs (project_id, pipeline_id, pipeline_name, steps, params, run_as)
		   VALUES ($1::uuid, $2::uuid, $3, $4::jsonb, $5::jsonb, NULLIF($6, '')::uuid) RETURNING *)
		 SELECT `+pipelineRunColumns+` FROM r`,
		p.ProjectID, p.ID, p.Name, stepsJSON, paramsJSON, p.SavedBy))
	if err != nil {
		return r, fmt.Errorf("db: start pipeline run: %w", err)
	}
	return r, nil
}

// ListPipelineRuns returns a project's newest pipeline runs.
func (d *DB) ListPipelineRuns(ctx context.Context, projectID string, limit int) ([]pipelines.Run, error) {
	return d.queryPipelineRuns(ctx, `r.project_id = $1::uuid ORDER BY r.submitted_at DESC LIMIT $2`, projectID, limit)
}

// GetPipelineRun fetches one of a project's pipeline runs.
func (d *DB) GetPipelineRun(ctx context.Context, projectID, id string) (pipelines.Run, error) {
	r, err := scanPipelineRun(d.pool.QueryRow(ctx,
		`SELECT `+pipelineRunColumns+` FROM control_plane.pipeline_runs r WHERE r.project_id = $1::uuid AND r.id::text = $2`,
		projectID, id))
	if err != nil {
		return r, notFound(err, "pipeline run "+id)
	}
	return r, nil
}

// RunningPipelineRuns returns every project's running pipeline runs, oldest
// first: the orchestrator's work list.
func (d *DB) RunningPipelineRuns(ctx context.Context) ([]pipelines.Run, error) {
	return d.queryPipelineRuns(ctx, `r.status = 'running' ORDER BY r.submitted_at`)
}

// SetPipelineRunProgress records how many of a running run's steps are
// done (current_step). A run that already stopped is left alone.
func (d *DB) SetPipelineRunProgress(ctx context.Context, id string, completed int) error {
	_, err := d.pool.Exec(ctx,
		`UPDATE control_plane.pipeline_runs SET current_step = $2
		 WHERE id = $1::uuid AND status = 'running'`, id, completed)
	if err != nil {
		return fmt.Errorf("db: set pipeline run progress: %w", err)
	}
	return nil
}

// FinishPipelineRun ends a running run with status (and an error message
// for failed/cancelled). It is a no-op on a run that already ended.
func (d *DB) FinishPipelineRun(ctx context.Context, id string, status jobs.Status, errMsg *string) (bool, error) {
	tag, err := d.pool.Exec(ctx,
		`UPDATE control_plane.pipeline_runs SET status = $2, error = $3, finished_at = now()
		 WHERE id = $1::uuid AND status = 'running'`, id, string(status), errMsg)
	if err != nil {
		return false, fmt.Errorf("db: finish pipeline run: %w", err)
	}
	return tag.RowsAffected() == 1, nil
}

// CancelRunningPipelineRuns cancels every running pipeline run of a project
// (the Pipelines screen's Stop all). Their jobs are cancelled separately.
func (d *DB) CancelRunningPipelineRuns(ctx context.Context, projectID string) error {
	_, err := d.pool.Exec(ctx,
		`UPDATE control_plane.pipeline_runs SET status = 'cancelled', error = 'Cancelled by user', finished_at = now()
		 WHERE project_id = $1::uuid AND status = 'running'`, projectID)
	if err != nil {
		return fmt.Errorf("db: cancel pipeline runs: %w", err)
	}
	return nil
}

// InsertStepJobRun creates the queued job run for one step of a pipeline
// run, but only while that run is still running: FOR SHARE makes a
// concurrent cancel wait for this insert (and then cancel the new job too)
// or win outright (and then nothing is inserted). ok is false when the run
// had stopped or the step already has a job.
func (d *DB) InsertStepJobRun(ctx context.Context, pipelineRunID string, stepIndex int, jobType string, params []byte) (run jobs.Run, ok bool, err error) {
	run, err = scanRun(d.pool.QueryRow(ctx,
		`INSERT INTO control_plane.job_runs (project_id, job_type, params, pipeline_run_id, step_index)
		 SELECT project_id, $3, $4, id, $2 FROM control_plane.pipeline_runs
		  WHERE id = $1::uuid AND status = 'running' FOR SHARE
		 ON CONFLICT (pipeline_run_id, step_index) WHERE pipeline_run_id IS NOT NULL DO NOTHING
		 RETURNING `+runColumns,
		pipelineRunID, stepIndex, jobType, params))
	if errors.Is(err, pgx.ErrNoRows) {
		return jobs.Run{}, false, nil
	}
	if err != nil {
		return jobs.Run{}, false, fmt.Errorf("db: insert step job run: %w", err)
	}
	return run, true, nil
}

// ClaimDuePipelines returns the scheduled pipelines due at now and, in the
// same transaction, moves each one's next run to what next returns (nil
// stops it). Rows another claimer holds are skipped, so a due pipeline is
// claimed exactly once even with several control-planes.
func (d *DB) ClaimDuePipelines(ctx context.Context, now time.Time, next func(pipelines.Pipeline) *time.Time) ([]pipelines.Pipeline, error) {
	tx, err := d.pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("db: claim due pipelines: %w", err)
	}
	defer tx.Rollback(ctx) //nolint:errcheck

	rows, err := tx.Query(ctx,
		`SELECT `+pipelineColumns+` FROM control_plane.pipelines
		  WHERE next_run_at IS NOT NULL AND next_run_at <= $1
		  ORDER BY next_run_at FOR UPDATE SKIP LOCKED`, now)
	if err != nil {
		return nil, fmt.Errorf("db: claim due pipelines: %w", err)
	}
	var due []pipelines.Pipeline
	for rows.Next() {
		p, err := scanPipeline(rows)
		if err != nil {
			rows.Close()
			return nil, err
		}
		due = append(due, p)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for _, p := range due {
		if _, err := tx.Exec(ctx, `UPDATE control_plane.pipelines SET next_run_at = $2 WHERE id = $1::uuid`, p.ID, next(p)); err != nil {
			return nil, fmt.Errorf("db: advance schedule of %s: %w", p.Name, err)
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("db: claim due pipelines: %w", err)
	}
	return due, nil
}

// HasRunningRun reports whether the pipeline has a run still going.
func (d *DB) HasRunningRun(ctx context.Context, pipelineID string) (bool, error) {
	var busy bool
	err := d.pool.QueryRow(ctx,
		`SELECT EXISTS (SELECT 1 FROM control_plane.pipeline_runs WHERE pipeline_id = $1::uuid AND status = 'running')`,
		pipelineID).Scan(&busy)
	if err != nil {
		return false, fmt.Errorf("db: pipeline running: %w", err)
	}
	return busy, nil
}
