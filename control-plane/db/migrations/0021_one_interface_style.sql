-- The console has one look now: interface styles and shadow depth are gone.
-- Dark is the install's default, and the default accent is lamp. People keep
-- the theme they chose; the old default accent becomes the new one.
ALTER TABLE control_plane.user_appearance_settings
    DROP COLUMN IF EXISTS visual_mode,
    DROP COLUMN IF EXISTS shadow_scale;
ALTER TABLE control_plane.appearance_settings
    DROP COLUMN IF EXISTS visual_mode,
    DROP COLUMN IF EXISTS shadow_scale;

UPDATE control_plane.appearance_settings SET theme_override = 'dark', accent_id = 'lamp';
UPDATE control_plane.user_appearance_settings SET accent_id = 'lamp' WHERE accent_id = 'ember-500';
