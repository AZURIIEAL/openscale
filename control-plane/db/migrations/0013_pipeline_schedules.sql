-- Phase D: pipelines can run on a schedule. `schedule` is a cron expression
-- (internal/schedule, UTC); `next_run_at` is when the scheduler starts the
-- next run, NULL for pipelines only run by hand.
ALTER TABLE control_plane.pipelines
    ADD COLUMN IF NOT EXISTS schedule text,
    ADD COLUMN IF NOT EXISTS next_run_at timestamptz;

CREATE INDEX IF NOT EXISTS pipelines_next_run_at_idx
    ON control_plane.pipelines (next_run_at) WHERE next_run_at IS NOT NULL;
