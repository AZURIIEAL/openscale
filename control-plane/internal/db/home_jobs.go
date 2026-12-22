package db

import (
	"context"
	"encoding/json"
	"fmt"
	"time"
)

// HomeJob is one thing that runs in a project, as Home's job cards show it:
// a saved pipeline, or a job someone ran on its own.
type HomeJob struct {
	Kind string `json:"kind"` // pipeline | job
	// Name is the pipeline's name, or the job type.
	Name string `json:"name"`
	// Target is the dataset a one-off job works on, "" when it names none.
	Target       string     `json:"target,omitempty"`
	Schedule     string     `json:"schedule,omitempty"`
	ScheduleText string     `json:"scheduleText,omitempty"` // filled in by the API
	NextRunAt    *time.Time `json:"nextRunAt,omitempty"`
	// Runs are the latest runs, newest first; empty if it never ran.
	Runs []HomeJobRun `json:"runs"`
}

// HomeJobRun is one run of a HomeJob.
type HomeJobRun struct {
	ID          string     `json:"id"`
	Status      string     `json:"status"`
	SubmittedAt time.Time  `json:"submittedAt"`
	StartedAt   *time.Time `json:"startedAt,omitempty"`
	FinishedAt  *time.Time `json:"finishedAt,omitempty"`
	// StepsDone of StepsTotal steps have finished (pipelines only).
	StepsDone  int `json:"stepsDone"`
	StepsTotal int `json:"stepsTotal"`
	// Step names the step that failed, else the one running or last run.
	Step  string  `json:"step,omitempty"`
	Error *string `json:"error,omitempty"`
	// LogRunID is the job run whose log explains this run: Step's.
	LogRunID string `json:"logRunId,omitempty"`
	Rows     *int64 `json:"rowsProcessed,omitempty"`
	// Params repeat the run; only on the newest one, where it is offered.
	Params map[string]any `json:"params,omitempty"`
}

// The rows are one per run, a job's runs together and newest first. A
// pipeline without runs is one row with a NULL run.
const homeJobsSQL = `
WITH pipeline_rows AS (
  SELECT 'pipeline' AS kind, p.name, '' AS target, coalesce(p.schedule, '') AS schedule, p.next_run_at,
         r.id, r.status, r.submitted_at, r.submitted_at AS started_at, r.finished_at,
         coalesce(r.current_step, 0) AS steps_done, coalesce(jsonb_array_length(r.steps), 0) AS steps_total,
         coalesce(r.steps -> j.step_index ->> 'id', '') AS step,
         coalesce(CASE WHEN j.status = 'failed' THEN j.error END, r.error) AS error,
         coalesce(j.id::text, '') AS log_run_id, NULL::bigint AS rows_processed, r.params
    FROM control_plane.pipelines p
    LEFT JOIN LATERAL (
      SELECT * FROM control_plane.pipeline_runs r
       WHERE r.pipeline_id = p.id AND r.project_id = p.project_id
       ORDER BY r.submitted_at DESC LIMIT $2) r ON true
    LEFT JOIN LATERAL (
      SELECT * FROM control_plane.job_runs j WHERE j.pipeline_run_id = r.id
       ORDER BY j.status = 'failed' DESC, j.status = 'running' DESC, j.step_index DESC LIMIT 1) j ON true
   WHERE p.project_id = $1::uuid
), single_rows AS (
  SELECT *, row_number() OVER (PARTITION BY job_type, target ORDER BY submitted_at DESC) AS nth
    FROM (SELECT *, coalesce(params ->> 'dataset_name', params ->> 'output', params ->> 'dataset', '') AS target
            FROM control_plane.job_runs
           WHERE project_id = $1::uuid AND pipeline_run_id IS NULL
             AND submitted_at > now() - make_interval(days => $3)) j
)
SELECT kind, name, target, schedule, next_run_at, coalesce(id::text, ''), coalesce(status, ''), submitted_at, started_at,
       finished_at, steps_done, steps_total, step, error, log_run_id, rows_processed, params
  FROM (SELECT * FROM pipeline_rows
        UNION ALL
        SELECT 'job', job_type, target, '', NULL, id, status, submitted_at, started_at, finished_at,
               0, 0, '', error, id::text, rows_processed, params
          FROM single_rows WHERE nth <= $2) x
 ORDER BY kind DESC, name, target, submitted_at DESC`

// ProjectHomeJobs returns every pipeline of a project and the one-off jobs
// of the last `days` days, each with its newest `perJob` runs. One-off runs
// of the same job on the same dataset count as one job.
func (d *DB) ProjectHomeJobs(ctx context.Context, projectID string, perJob, days int) ([]HomeJob, error) {
	rows, err := d.pool.Query(ctx, homeJobsSQL, projectID, perJob, days)
	if err != nil {
		return nil, fmt.Errorf("db: home jobs: %w", err)
	}
	defer rows.Close()
	out := []HomeJob{}
	for rows.Next() {
		var j HomeJob
		var r HomeJobRun
		var submitted *time.Time
		var params []byte
		if err := rows.Scan(&j.Kind, &j.Name, &j.Target, &j.Schedule, &j.NextRunAt, &r.ID, &r.Status, &submitted, &r.StartedAt,
			&r.FinishedAt, &r.StepsDone, &r.StepsTotal, &r.Step, &r.Error, &r.LogRunID, &r.Rows, &params); err != nil {
			return nil, fmt.Errorf("db: scan home jobs: %w", err)
		}
		if n := len(out); n == 0 || out[n-1].Kind != j.Kind || out[n-1].Name != j.Name || out[n-1].Target != j.Target {
			j.Runs = []HomeJobRun{}
			out = append(out, j)
		}
		if submitted == nil {
			continue
		}
		job := &out[len(out)-1]
		r.SubmittedAt = *submitted
		if len(job.Runs) == 0 && len(params) > 0 {
			if err := json.Unmarshal(params, &r.Params); err != nil {
				return nil, fmt.Errorf("db: home jobs: run %s: bad params json: %w", r.ID, err)
			}
		}
		job.Runs = append(job.Runs, r)
	}
	return out, rows.Err()
}
