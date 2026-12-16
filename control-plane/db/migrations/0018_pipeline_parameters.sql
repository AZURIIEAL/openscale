-- Pipelines take parameters ({{params.<name>}} in any step's text params),
-- each with a default. A run records the values it used; they also reach
-- every job as run variables (getvariable('name') in rules and SQL).
ALTER TABLE control_plane.pipelines
    ADD COLUMN IF NOT EXISTS parameters jsonb NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE control_plane.pipeline_runs
    ADD COLUMN IF NOT EXISTS params jsonb NOT NULL DEFAULT '{}'::jsonb;
