-- Phase B: identity. People sign in; organizations own projects; a member's
-- role in an organization (owner > admin > editor > viewer) decides what
-- they may do in every project it owns. Tokens of every kind are stored as
-- their sha256 only (internal/auth), never in a usable form.

CREATE TABLE IF NOT EXISTS control_plane.users (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email             TEXT NOT NULL,
    name              TEXT NOT NULL DEFAULT '',
    -- argon2id, encoded; NULL for accounts that can't sign in with one.
    password_hash     TEXT,
    -- Runs the install itself: the Infrastructure screen, Jupyter.
    is_instance_admin BOOLEAN NOT NULL DEFAULT FALSE,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_login_at     TIMESTAMPTZ,
    disabled_at       TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_idx ON control_plane.users (lower(email));

CREATE TABLE IF NOT EXISTS control_plane.organizations (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    slug       TEXT NOT NULL UNIQUE,
    name       TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS control_plane.memberships (
    org_id     UUID NOT NULL REFERENCES control_plane.organizations(id) ON DELETE CASCADE,
    user_id    UUID NOT NULL REFERENCES control_plane.users(id) ON DELETE CASCADE,
    role       TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'editor', 'viewer')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (org_id, user_id)
);
CREATE INDEX IF NOT EXISTS memberships_user_idx ON control_plane.memberships (user_id);

-- Every project belongs to one organization. Projects created before
-- identity existed go to a "default" organization, which the first owner's
-- setup adopts (renaming it), so nothing is orphaned by the upgrade.
ALTER TABLE control_plane.projects
    ADD COLUMN IF NOT EXISTS org_id UUID REFERENCES control_plane.organizations(id);

INSERT INTO control_plane.organizations (slug, name)
SELECT 'default', 'My organization'
 WHERE EXISTS (SELECT 1 FROM control_plane.projects WHERE org_id IS NULL)
ON CONFLICT (slug) DO NOTHING;

UPDATE control_plane.projects
   SET org_id = (SELECT id FROM control_plane.organizations WHERE slug = 'default')
 WHERE org_id IS NULL;

ALTER TABLE control_plane.projects ALTER COLUMN org_id SET NOT NULL;
CREATE INDEX IF NOT EXISTS projects_org_idx ON control_plane.projects (org_id);

-- Browser sessions: the cookie holds the token, this table its hash.
CREATE TABLE IF NOT EXISTS control_plane.sessions (
    token_hash   TEXT PRIMARY KEY,
    user_id      UUID NOT NULL REFERENCES control_plane.users(id) ON DELETE CASCADE,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at   TIMESTAMPTZ NOT NULL,
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    user_agent   TEXT NOT NULL DEFAULT '',
    ip           TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON control_plane.sessions (user_id);

-- Personal API tokens (Authorization: Bearer osk_...), acting as their user.
CREATE TABLE IF NOT EXISTS control_plane.api_tokens (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id        UUID NOT NULL REFERENCES control_plane.users(id) ON DELETE CASCADE,
    name           TEXT NOT NULL,
    token_hash     TEXT NOT NULL UNIQUE,
    -- The first characters of the token, so a list can tell tokens apart.
    display_prefix TEXT NOT NULL,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_used_at   TIMESTAMPTZ,
    expires_at     TIMESTAMPTZ,
    revoked_at     TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS api_tokens_user_idx ON control_plane.api_tokens (user_id);

-- Invitations into an organization, sent as a one-time link.
CREATE TABLE IF NOT EXISTS control_plane.invitations (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    org_id      UUID NOT NULL REFERENCES control_plane.organizations(id) ON DELETE CASCADE,
    email       TEXT NOT NULL,
    role        TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'editor', 'viewer')),
    token_hash  TEXT NOT NULL UNIQUE,
    invited_by  UUID REFERENCES control_plane.users(id) ON DELETE SET NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at  TIMESTAMPTZ NOT NULL,
    accepted_at TIMESTAMPTZ,
    revoked_at  TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS invitations_org_idx ON control_plane.invitations (org_id);

-- One-time password reset links, made by an admin for a member (no email
-- server is assumed) or by the user themselves once mail exists.
CREATE TABLE IF NOT EXISTS control_plane.password_resets (
    token_hash TEXT PRIMARY KEY,
    user_id    UUID NOT NULL REFERENCES control_plane.users(id) ON DELETE CASCADE,
    created_by UUID REFERENCES control_plane.users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL,
    used_at    TIMESTAMPTZ
);

-- Who did what: sign-ins, membership changes, token changes.
CREATE TABLE IF NOT EXISTS control_plane.audit_log (
    id      BIGSERIAL PRIMARY KEY,
    at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    org_id  UUID REFERENCES control_plane.organizations(id) ON DELETE CASCADE,
    user_id UUID REFERENCES control_plane.users(id) ON DELETE SET NULL,
    action  TEXT NOT NULL,
    target  TEXT NOT NULL DEFAULT '',
    details JSONB NOT NULL DEFAULT '{}'::jsonb,
    ip      TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS audit_log_org_idx ON control_plane.audit_log (org_id, at DESC);
