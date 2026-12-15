-- Phase F: sign in with GitHub or Google. Each row ties a provider's
-- account (by its stable id) to an OpenScale account, so a later change of
-- address at the provider still signs the same person in.
CREATE TABLE IF NOT EXISTS control_plane.user_identities (
    provider   TEXT NOT NULL,
    subject    TEXT NOT NULL,
    user_id    UUID NOT NULL REFERENCES control_plane.users(id) ON DELETE CASCADE,
    email      TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_used_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (provider, subject)
);
CREATE INDEX IF NOT EXISTS user_identities_user_idx ON control_plane.user_identities (user_id);
