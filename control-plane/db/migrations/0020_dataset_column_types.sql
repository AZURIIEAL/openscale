-- Types people chose for a dataset's columns, {"code": "VARCHAR"}; columns
-- not listed keep the type inferred from the files. Applied by every ingest.
ALTER TABLE control_plane.datasets
    ADD COLUMN IF NOT EXISTS column_types jsonb NOT NULL DEFAULT '{}'::jsonb;
