-- Python and notebook steps run code as a person: the one who last saved
-- the pipeline (they must be an instance admin to add such steps). A run
-- keeps who it runs as, so editing the pipeline mid-run changes nothing.
ALTER TABLE control_plane.pipelines
    ADD COLUMN IF NOT EXISTS saved_by uuid REFERENCES control_plane.users(id) ON DELETE SET NULL;

ALTER TABLE control_plane.pipeline_runs
    ADD COLUMN IF NOT EXISTS run_as uuid REFERENCES control_plane.users(id) ON DELETE SET NULL;
