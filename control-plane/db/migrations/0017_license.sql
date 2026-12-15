-- Phase F: the install's license key (one row). The key itself carries the
-- signed terms; nothing here is trusted without checking its signature.
CREATE TABLE IF NOT EXISTS control_plane.install_license (
    id         INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    license_key TEXT NOT NULL,
    updated_by UUID REFERENCES control_plane.users(id) ON DELETE SET NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
