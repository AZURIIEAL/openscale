package db

import (
	"context"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"

	"github.com/AZURIIEAL/openscale/control-plane/internal/suggestions"
)

// ErrTooMany is returned when a project already has the most open
// suggestions it may hold.
var ErrTooMany = errors.New("too many")

const suggestionSelect = `
SELECT s.id::text, s.project_id::text, s.kind, s.target, s.title, s.rationale, s.change, s.status,
       coalesce(p.id::text, ''), coalesce(p.name, ''), coalesce(p.email, ''),
       d.id::text, d.name, d.email, s.decided_at, s.last_error, s.created_at
FROM control_plane.suggestions s
LEFT JOIN control_plane.users p ON p.id = s.proposed_by
LEFT JOIN control_plane.users d ON d.id = s.decided_by`

func scanSuggestion(row pgx.Row) (suggestions.Suggestion, error) {
	var s suggestions.Suggestion
	var change []byte
	var decidedID, decidedName, decidedEmail *string
	err := row.Scan(&s.ID, &s.ProjectID, &s.Kind, &s.Target, &s.Title, &s.Rationale, &change, &s.Status,
		&s.ProposedBy.ID, &s.ProposedBy.Name, &s.ProposedBy.Email,
		&decidedID, &decidedName, &decidedEmail, &s.DecidedAt, &s.LastError, &s.CreatedAt)
	if err != nil {
		return s, err
	}
	s.Change = change
	if decidedID != nil {
		s.DecidedBy = &suggestions.Person{ID: *decidedID, Name: deref(decidedName), Email: deref(decidedEmail)}
	}
	return s, nil
}

func deref(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}

// CreateSuggestion stores a normalized proposal as pending. ErrTooMany when
// the project already has suggestions.MaxPending open ones.
func (d *DB) CreateSuggestion(ctx context.Context, projectID, userID string, in suggestions.Input) (suggestions.Suggestion, error) {
	var id string
	err := d.pool.QueryRow(ctx, `
		INSERT INTO control_plane.suggestions (project_id, kind, target, title, rationale, change, proposed_by)
		SELECT $1::uuid, $2, $3, $4, $5, $6, $7::uuid
		WHERE (SELECT count(*) FROM control_plane.suggestions
		       WHERE project_id = $1::uuid AND status = 'pending') < $8
		RETURNING id::text`,
		projectID, in.Kind, in.Target, in.Title, in.Rationale, []byte(in.Change), userID, suggestions.MaxPending,
	).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return suggestions.Suggestion{}, ErrTooMany
	}
	if err != nil {
		return suggestions.Suggestion{}, fmt.Errorf("db: create suggestion: %w", err)
	}
	return d.GetSuggestion(ctx, projectID, id)
}

// GetSuggestion reads one of the project's suggestions.
func (d *DB) GetSuggestion(ctx context.Context, projectID, id string) (suggestions.Suggestion, error) {
	s, err := scanSuggestion(d.pool.QueryRow(ctx,
		suggestionSelect+` WHERE s.project_id = $1::uuid AND s.id::text = $2`, projectID, id))
	if errors.Is(err, pgx.ErrNoRows) {
		return s, ErrNotFound
	}
	if err != nil {
		return s, fmt.Errorf("db: get suggestion: %w", err)
	}
	return s, nil
}

// ListSuggestions returns the project's suggestions, newest first; status
// "" means all of them. At most 200.
func (d *DB) ListSuggestions(ctx context.Context, projectID, status string) ([]suggestions.Suggestion, error) {
	rows, err := d.pool.Query(ctx,
		suggestionSelect+` WHERE s.project_id = $1::uuid AND ($2 = '' OR s.status = $2)
		ORDER BY s.created_at DESC LIMIT 200`, projectID, status)
	if err != nil {
		return nil, fmt.Errorf("db: list suggestions: %w", err)
	}
	defer rows.Close()
	out := []suggestions.Suggestion{}
	for rows.Next() {
		s, err := scanSuggestion(rows)
		if err != nil {
			return nil, fmt.Errorf("db: list suggestions: %w", err)
		}
		out = append(out, s)
	}
	return out, rows.Err()
}

// DecideSuggestion moves a pending suggestion to applied or dismissed.
// ErrConflict when it was already decided.
func (d *DB) DecideSuggestion(ctx context.Context, projectID, id, status, userID string) (suggestions.Suggestion, error) {
	tag, err := d.pool.Exec(ctx, `
		UPDATE control_plane.suggestions
		SET status = $3, decided_by = $4::uuid, decided_at = now(), last_error = NULL
		WHERE project_id = $1::uuid AND id::text = $2 AND status = 'pending'`,
		projectID, id, status, userID)
	if err != nil {
		return suggestions.Suggestion{}, fmt.Errorf("db: decide suggestion: %w", err)
	}
	if tag.RowsAffected() == 0 {
		if _, err := d.GetSuggestion(ctx, projectID, id); err != nil {
			return suggestions.Suggestion{}, err
		}
		return suggestions.Suggestion{}, ErrConflict
	}
	return d.GetSuggestion(ctx, projectID, id)
}

// NoteSuggestionError records why applying a pending suggestion failed.
func (d *DB) NoteSuggestionError(ctx context.Context, projectID, id, msg string) error {
	_, err := d.pool.Exec(ctx, `
		UPDATE control_plane.suggestions SET last_error = $3
		WHERE project_id = $1::uuid AND id::text = $2 AND status = 'pending'`, projectID, id, msg)
	if err != nil {
		return fmt.Errorf("db: note suggestion error: %w", err)
	}
	return nil
}
