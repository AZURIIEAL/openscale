package db

import (
	"context"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"
)

// AssistantSettings is what an instance admin chose for the assistant.
type AssistantSettings struct {
	// Provider answers unless a person picks another; "" when never chosen.
	Provider string
	// Keys are the saved API keys by provider.
	Keys map[string]string
}

func (d *DB) GetAssistantSettings(ctx context.Context) (AssistantSettings, error) {
	s := AssistantSettings{Keys: map[string]string{}}
	err := d.pool.QueryRow(ctx, `SELECT provider FROM control_plane.assistant_settings WHERE id = 1`).Scan(&s.Provider)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return s, fmt.Errorf("db: get assistant settings: %w", err)
	}
	rows, err := d.pool.Query(ctx, `SELECT provider, api_key FROM control_plane.assistant_keys`)
	if err != nil {
		return s, fmt.Errorf("db: get assistant keys: %w", err)
	}
	var provider, key string
	if _, err := pgx.ForEachRow(rows, []any{&provider, &key}, func() error {
		s.Keys[provider] = key
		return nil
	}); err != nil {
		return s, fmt.Errorf("db: get assistant keys: %w", err)
	}
	return s, nil
}

// SetAssistantProvider makes provider the default and, unless key is empty,
// saves its key.
func (d *DB) SetAssistantProvider(ctx context.Context, provider, key, userID string) error {
	err := pgx.BeginFunc(ctx, d.pool, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx,
			`INSERT INTO control_plane.assistant_settings (id, provider) VALUES (1, $1)
			 ON CONFLICT (id) DO UPDATE SET provider = EXCLUDED.provider, updated_at = now()`, provider); err != nil {
			return err
		}
		if key == "" {
			return nil
		}
		_, err := tx.Exec(ctx,
			`INSERT INTO control_plane.assistant_keys (provider, api_key, updated_by) VALUES ($1, $2, $3)
			 ON CONFLICT (provider) DO UPDATE SET api_key = EXCLUDED.api_key, updated_by = EXCLUDED.updated_by, updated_at = now()`,
			provider, key, userID)
		return err
	})
	if err != nil {
		return fmt.Errorf("db: set assistant provider: %w", err)
	}
	return nil
}

// DeleteAssistantKey forgets a provider's saved key.
func (d *DB) DeleteAssistantKey(ctx context.Context, provider string) error {
	if _, err := d.pool.Exec(ctx, `DELETE FROM control_plane.assistant_keys WHERE provider = $1`, provider); err != nil {
		return fmt.Errorf("db: delete assistant key: %w", err)
	}
	return nil
}
