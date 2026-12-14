-- Appearance becomes each person's own choice. The single row from 0004
-- stays as the install's default for anyone who has not chosen yet.
CREATE TABLE IF NOT EXISTS control_plane.user_appearance_settings (
    user_id        UUID PRIMARY KEY REFERENCES control_plane.users(id) ON DELETE CASCADE,
    theme_override TEXT NOT NULL,
    visual_mode    TEXT NOT NULL,
    accent_id      TEXT NOT NULL,
    shadow_scale   DOUBLE PRECISION NOT NULL,
    ui_scale       DOUBLE PRECISION NOT NULL,
    chart_style    TEXT NOT NULL,
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- The chart style was only ever kept in the browser; the default row gets it too.
ALTER TABLE control_plane.appearance_settings
    ADD COLUMN IF NOT EXISTS chart_style TEXT NOT NULL DEFAULT 'hatch';
