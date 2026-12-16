package db

import (
	"context"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"

	"github.com/AZURIIEAL/openscale/control-plane/internal/jobs"
)

// MarkJobRunning moves a queued run to running. False means it isn't
// queued any more (someone cancelled it first), so it must not start.
func (d *DB) MarkJobRunning(ctx context.Context, id string) (bool, error) {
	tag, err := d.pool.Exec(ctx,
		`UPDATE control_plane.job_runs SET status = 'running', started_at = now()
		 WHERE id = $1::uuid AND status = 'queued'`, id)
	if err != nil {
		return false, fmt.Errorf("db: mark job running: %w", err)
	}
	return tag.RowsAffected() == 1, nil
}

// FinishJobRun records a run's outcome and returns the status stored. A
// run someone cancelled stays cancelled (its log is still saved), as the
// worker does it.
func (d *DB) FinishJobRun(ctx context.Context, id string, status jobs.Status, errMsg *string, log string) (jobs.Status, error) {
	var stored jobs.Status
	err := d.pool.QueryRow(ctx,
		`UPDATE control_plane.job_runs
		    SET status = CASE WHEN status = 'cancelled' THEN status ELSE $2 END,
		        finished_at = CASE WHEN status = 'cancelled' THEN finished_at ELSE now() END,
		        error = CASE WHEN status = 'cancelled' THEN error ELSE $3 END,
		        log_output = $4
		  WHERE id = $1::uuid RETURNING status`, id, string(status), errMsg, log).Scan(&stored)
	if err != nil {
		return "", fmt.Errorf("db: finish job run: %w", err)
	}
	return stored, nil
}

// FailOrphanedRuns fails runs of the given job types still queued or
// running: the control-plane runs those itself, so after a restart nobody
// is running them any more.
func (d *DB) FailOrphanedRuns(ctx context.Context, jobTypes []string) (int64, error) {
	tag, err := d.pool.Exec(ctx,
		`UPDATE control_plane.job_runs
		    SET status = 'failed', finished_at = now(), error = 'the control-plane restarted while this step ran'
		  WHERE job_type = ANY($1) AND status IN ('queued', 'running')`, jobTypes)
	if err != nil {
		return 0, fmt.Errorf("db: fail orphaned runs: %w", err)
	}
	return tag.RowsAffected(), nil
}

// PipelineRunAs is who a pipeline run's code steps run as ("" for no one:
// the pipeline was saved before runs recorded it, or the user is gone).
func (d *DB) PipelineRunAs(ctx context.Context, pipelineRunID string) (string, error) {
	var id *string
	err := d.pool.QueryRow(ctx,
		`SELECT run_as::text FROM control_plane.pipeline_runs WHERE id = $1::uuid`, pipelineRunID).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", fmt.Errorf("db: pipeline run %s: %w", pipelineRunID, ErrNotFound)
	}
	if err != nil {
		return "", fmt.Errorf("db: pipeline run as: %w", err)
	}
	if id == nil {
		return "", nil
	}
	return *id, nil
}
