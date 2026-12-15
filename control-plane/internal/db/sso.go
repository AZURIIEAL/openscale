package db

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/AZURIIEAL/openscale/control-plane/internal/auth"
)

// UserIdentity is an outside account (GitHub, Google) a user signs in with.
type UserIdentity struct {
	Provider   string    `json:"provider"`
	Email      string    `json:"email"`
	CreatedAt  time.Time `json:"createdAt"`
	LastUsedAt time.Time `json:"lastUsedAt"`
}

// SSOSignIn finds who a provider's verified account signs in as, in order:
// the account already linked to it; the enabled account with that email
// (which it links); or, when that email has pending invitations, a new
// account without a password that joins every organization inviting it.
// Anyone else is ErrNotFound: SSO never lets a stranger in.
func (d *DB) SSOSignIn(ctx context.Context, provider, subject, email, name string) (auth.User, error) {
	email = auth.NormalizeEmail(email)
	tx, err := d.pool.Begin(ctx)
	if err != nil {
		return auth.User{}, fmt.Errorf("db: sso sign-in: %w", err)
	}
	defer tx.Rollback(ctx) //nolint:errcheck

	var linkedUser string
	var disabled bool
	err = tx.QueryRow(ctx,
		`SELECT u.id::text, u.disabled_at IS NOT NULL FROM control_plane.user_identities i
		   JOIN control_plane.users u ON u.id = i.user_id
		  WHERE i.provider = $1 AND i.subject = $2`, provider, subject).Scan(&linkedUser, &disabled)
	switch {
	case err == nil && disabled:
		return auth.User{}, fmt.Errorf("db: sso user disabled: %w", ErrNotFound)
	case err == nil:
		if _, err := tx.Exec(ctx,
			`UPDATE control_plane.user_identities SET email = $3, last_used_at = now()
			  WHERE provider = $1 AND subject = $2`, provider, subject, email); err != nil {
			return auth.User{}, fmt.Errorf("db: sso touch identity: %w", err)
		}
		u, err := scanUser(tx.QueryRow(ctx, `SELECT `+userColumns+` FROM control_plane.users u WHERE u.id = $1::uuid`, linkedUser))
		if err != nil {
			return auth.User{}, userErr(err, "sso user")
		}
		return u, commit(ctx, tx)
	case !errors.Is(err, pgx.ErrNoRows):
		return auth.User{}, fmt.Errorf("db: sso identity: %w", err)
	}

	var u auth.User
	var exists bool
	err = tx.QueryRow(ctx,
		`SELECT u.disabled_at IS NULL FROM control_plane.users u WHERE lower(u.email) = lower($1)`, email).Scan(&exists)
	switch {
	case err == nil && !exists:
		return auth.User{}, fmt.Errorf("db: sso user disabled: %w", ErrNotFound)
	case err == nil:
		if u, err = scanUser(tx.QueryRow(ctx,
			`SELECT `+userColumns+` FROM control_plane.users u WHERE lower(u.email) = lower($1)`, email)); err != nil {
			return auth.User{}, userErr(err, "sso user")
		}
	case errors.Is(err, pgx.ErrNoRows):
		if u, err = joinFromInvitations(ctx, tx, email, name); err != nil {
			return auth.User{}, err
		}
	default:
		return auth.User{}, fmt.Errorf("db: sso user: %w", err)
	}

	if _, err := tx.Exec(ctx,
		`INSERT INTO control_plane.user_identities (provider, subject, user_id, email) VALUES ($1, $2, $3::uuid, $4)`,
		provider, subject, u.ID, email); err != nil {
		return auth.User{}, fmt.Errorf("db: sso link identity: %w", err)
	}
	return u, commit(ctx, tx)
}

// grant is one membership an invitation promised.
type grant struct{ org, role string }

// claimInvitations marks every pending invitation for email accepted and
// returns what they promised.
func claimInvitations(ctx context.Context, tx pgx.Tx, email string) ([]grant, error) {
	rows, err := tx.Query(ctx,
		`UPDATE control_plane.invitations i SET accepted_at = now()
		  WHERE lower(i.email) = lower($1) AND `+pendingInvitation+`
		 RETURNING i.org_id::text, i.role`, email)
	if err != nil {
		return nil, fmt.Errorf("db: claim invitations: %w", err)
	}
	defer rows.Close()
	var grants []grant
	for rows.Next() {
		var g grant
		if err := rows.Scan(&g.org, &g.role); err != nil {
			return nil, fmt.Errorf("db: claim invitations: %w", err)
		}
		grants = append(grants, g)
	}
	return grants, rows.Err()
}

func addMemberships(ctx context.Context, tx pgx.Tx, userID string, grants []grant) error {
	for _, g := range grants {
		if _, err := tx.Exec(ctx,
			`INSERT INTO control_plane.memberships (org_id, user_id, role) VALUES ($1::uuid, $2::uuid, $3)
			 ON CONFLICT (org_id, user_id) DO NOTHING`, g.org, userID, g.role); err != nil {
			return fmt.Errorf("db: add membership: %w", err)
		}
	}
	return nil
}

// joinFromInvitations creates email's account from its pending invitations
// and accepts them all; ErrNotFound when there are none.
func joinFromInvitations(ctx context.Context, tx pgx.Tx, email, name string) (auth.User, error) {
	grants, err := claimInvitations(ctx, tx, email)
	if err != nil {
		return auth.User{}, err
	}
	if len(grants) == 0 {
		return auth.User{}, fmt.Errorf("db: no account or invitation for %s: %w", email, ErrNotFound)
	}
	if name == "" {
		name = email
	}
	u, err := createUser(ctx, tx, email, name, "", false)
	if err != nil {
		return auth.User{}, err
	}
	return u, addMemberships(ctx, tx, u.ID, grants)
}

// LinkIdentity ties a provider's account to userID.
func (d *DB) LinkIdentity(ctx context.Context, provider, subject, userID, email string) error {
	_, err := d.pool.Exec(ctx,
		`INSERT INTO control_plane.user_identities (provider, subject, user_id, email) VALUES ($1, $2, $3::uuid, $4)
		 ON CONFLICT (provider, subject) DO NOTHING`, provider, subject, userID, auth.NormalizeEmail(email))
	if err != nil {
		return fmt.Errorf("db: link identity: %w", err)
	}
	return nil
}

func commit(ctx context.Context, tx pgx.Tx) error {
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("db: commit: %w", err)
	}
	return nil
}

// ListUserIdentities returns the outside accounts userID signs in with.
func (d *DB) ListUserIdentities(ctx context.Context, userID string) ([]UserIdentity, error) {
	rows, err := d.pool.Query(ctx,
		`SELECT provider, email, created_at, last_used_at FROM control_plane.user_identities
		  WHERE user_id = $1::uuid ORDER BY provider, created_at`, userID)
	if err != nil {
		return nil, fmt.Errorf("db: list identities: %w", err)
	}
	defer rows.Close()
	out := []UserIdentity{}
	for rows.Next() {
		var i UserIdentity
		if err := rows.Scan(&i.Provider, &i.Email, &i.CreatedAt, &i.LastUsedAt); err != nil {
			return nil, fmt.Errorf("db: scan identity: %w", err)
		}
		out = append(out, i)
	}
	return out, rows.Err()
}
