-- The assistant's model provider and API keys, set by an instance admin in
-- Settings. A key here wins over the environment's. Keys are kept as they
-- are, since the admin can look at them again; only instance admins can.
CREATE TABLE IF NOT EXISTS control_plane.assistant_settings (
    id         INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    provider   TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS control_plane.assistant_keys (
    provider   TEXT PRIMARY KEY,
    api_key    TEXT NOT NULL CHECK (api_key <> ''),
    updated_by UUID REFERENCES control_plane.users(id) ON DELETE SET NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
