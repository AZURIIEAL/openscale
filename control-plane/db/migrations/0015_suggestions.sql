-- Changes an agent (or anyone) proposes for a person to apply or dismiss
-- (internal/suggestions). The change is the body of the API request that
-- applying it sends, as the person applying.
CREATE TABLE IF NOT EXISTS control_plane.suggestions (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id  UUID NOT NULL REFERENCES control_plane.projects(id) ON DELETE CASCADE,
    kind        TEXT NOT NULL,
    target      TEXT NOT NULL,
    title       TEXT NOT NULL,
    rationale   TEXT NOT NULL DEFAULT '',
    change      JSONB NOT NULL,
    status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'applied', 'dismissed')),
    proposed_by UUID REFERENCES control_plane.users(id) ON DELETE SET NULL,
    decided_by  UUID REFERENCES control_plane.users(id) ON DELETE SET NULL,
    decided_at  TIMESTAMPTZ,
    last_error  TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS suggestions_project_status
    ON control_plane.suggestions (project_id, status, created_at DESC);
