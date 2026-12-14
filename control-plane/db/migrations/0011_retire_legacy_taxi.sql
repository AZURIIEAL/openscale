-- Phase 4e-2: the taxi stages are gone. The NYC Taxi sample now lives in
-- samples/nyc_taxi/project.json and runs on the generic jobs.
--
-- On a fresh install the legacy `nyc-taxi` project seeded by 0005 holds
-- nothing but 0009's pipeline, so it is removed: a new install starts empty.
-- An install that used it keeps it as an ordinary project (its datasets,
-- runs and saved queries stay), minus the feature flag and the pipeline whose
-- job types no longer exist.

DELETE FROM control_plane.pipelines
 WHERE name = 'taxi'
   AND project_id IN (SELECT id FROM control_plane.projects WHERE features ? 'legacy_taxi');

DELETE FROM control_plane.projects p
 WHERE p.features ? 'legacy_taxi'
   AND NOT EXISTS (SELECT 1 FROM control_plane.job_runs r WHERE r.project_id = p.id)
   AND NOT EXISTS (SELECT 1 FROM control_plane.datasets d WHERE d.project_id = p.id)
   AND NOT EXISTS (SELECT 1 FROM control_plane.pipelines pl WHERE pl.project_id = p.id)
   AND NOT EXISTS (SELECT 1 FROM control_plane.saved_queries q WHERE q.project_id = p.id);

UPDATE control_plane.projects
   SET features = features - 'legacy_taxi'
 WHERE features ? 'legacy_taxi';

-- The worker retires job types it no longer registers on start-up; doing it
-- here as well means the run endpoint refuses them even before that.
UPDATE control_plane.job_definitions
   SET retired_at = now()
 WHERE retired_at IS NULL
   AND type IN ('ingest', 'silver', 'gold', 'features', 'fare_model', 'replay', 'reset');
