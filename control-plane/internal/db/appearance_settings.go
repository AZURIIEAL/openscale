package db

import (
	"context"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"
)

// AppearanceSettings are one person's UI preferences (interface style,
// theme, accent color, shadow/font scale -- see the frontend's
// app/theme-store.ts). The single row seeded by migration 0004 is the
// install's default for anyone who has not chosen yet.
type AppearanceSettings struct {
	ThemeOverride string  `json:"themeOverride"`
	VisualMode    string  `json:"visualMode"`
	AccentID      string  `json:"accentId"`
	ShadowScale   float64 `json:"shadowScale"`
	UIScale       float64 `json:"uiScale"`
	ChartStyle    string  `json:"chartStyle"`
}

// GetAppearanceSettings returns the user's own choice, or the install's
// default when they have none.
func (d *DB) GetAppearanceSettings(ctx context.Context, userID string) (AppearanceSettings, error) {
	var s AppearanceSettings
	err := d.pool.QueryRow(ctx,
		`SELECT theme_override, visual_mode, accent_id, shadow_scale, ui_scale, chart_style
		 FROM control_plane.user_appearance_settings WHERE user_id = $1`, userID,
	).Scan(&s.ThemeOverride, &s.VisualMode, &s.AccentID, &s.ShadowScale, &s.UIScale, &s.ChartStyle)
	if errors.Is(err, pgx.ErrNoRows) {
		err = d.pool.QueryRow(ctx,
			`SELECT theme_override, visual_mode, accent_id, shadow_scale, ui_scale, chart_style
			 FROM control_plane.appearance_settings WHERE id = TRUE`,
		).Scan(&s.ThemeOverride, &s.VisualMode, &s.AccentID, &s.ShadowScale, &s.UIScale, &s.ChartStyle)
	}
	if err != nil {
		return AppearanceSettings{}, fmt.Errorf("db: get appearance settings: %w", err)
	}
	return s, nil
}

// SetAppearanceSettings replaces the user's whole choice: the client always
// has (and sends) the complete state, never a patch.
func (d *DB) SetAppearanceSettings(ctx context.Context, userID string, s AppearanceSettings) (AppearanceSettings, error) {
	_, err := d.pool.Exec(ctx,
		`INSERT INTO control_plane.user_appearance_settings
		   (user_id, theme_override, visual_mode, accent_id, shadow_scale, ui_scale, chart_style, updated_at)
		 VALUES ($1, $2, $3, $4, $5, $6, $7, now())
		 ON CONFLICT (user_id) DO UPDATE SET
		   theme_override = EXCLUDED.theme_override,
		   visual_mode    = EXCLUDED.visual_mode,
		   accent_id      = EXCLUDED.accent_id,
		   shadow_scale   = EXCLUDED.shadow_scale,
		   ui_scale       = EXCLUDED.ui_scale,
		   chart_style    = EXCLUDED.chart_style,
		   updated_at     = now()`,
		userID, s.ThemeOverride, s.VisualMode, s.AccentID, s.ShadowScale, s.UIScale, s.ChartStyle,
	)
	if err != nil {
		return AppearanceSettings{}, fmt.Errorf("db: set appearance settings: %w", err)
	}
	return s, nil
}
