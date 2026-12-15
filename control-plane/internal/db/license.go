package db

import (
	"context"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"
)

// CountPaidSeats counts the people holding or promised a paid role (editor
// and up) across the install, each email once: enabled members with one,
// and pending invitations for one. extraEmail, when set, is counted too,
// to ask "how many seats if this person had a paid role?".
func (d *DB) CountPaidSeats(ctx context.Context, extraEmail string) (int, error) {
	var n int
	err := d.pool.QueryRow(ctx,
		`SELECT count(*) FROM (
		   SELECT lower(u.email) FROM control_plane.memberships m
		     JOIN control_plane.users u ON u.id = m.user_id
		    WHERE m.role <> 'viewer' AND u.disabled_at IS NULL
		   UNION
		   SELECT lower(i.email) FROM control_plane.invitations i
		    WHERE i.role <> 'viewer' AND `+pendingInvitation+`
		   UNION
		   SELECT lower($1::text) WHERE $1::text <> ''
		 ) seats`, extraEmail).Scan(&n)
	if err != nil {
		return 0, fmt.Errorf("db: count paid seats: %w", err)
	}
	return n, nil
}

// GetLicenseKey returns the install's stored license key, "" when none.
func (d *DB) GetLicenseKey(ctx context.Context) (string, error) {
	var key string
	err := d.pool.QueryRow(ctx, `SELECT license_key FROM control_plane.install_license WHERE id = 1`).Scan(&key)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", nil
	}
	if err != nil {
		return "", fmt.Errorf("db: license key: %w", err)
	}
	return key, nil
}

// SetLicenseKey stores the install's license key (checked by the caller).
func (d *DB) SetLicenseKey(ctx context.Context, key, userID string) error {
	_, err := d.pool.Exec(ctx,
		`INSERT INTO control_plane.install_license (id, license_key, updated_by) VALUES (1, $1, NULLIF($2, '')::uuid)
		 ON CONFLICT (id) DO UPDATE SET license_key = EXCLUDED.license_key, updated_by = EXCLUDED.updated_by, updated_at = now()`,
		key, userID)
	if err != nil {
		return fmt.Errorf("db: set license key: %w", err)
	}
	return nil
}

// CountPendingInvitations counts the pending invitations for email, of any role.
func (d *DB) CountPendingInvitations(ctx context.Context, email string) (int, error) {
	var n int
	err := d.pool.QueryRow(ctx,
		`SELECT count(*) FROM control_plane.invitations i WHERE lower(i.email) = lower($1) AND `+pendingInvitation, email).Scan(&n)
	if err != nil {
		return 0, fmt.Errorf("db: count invitations: %w", err)
	}
	return n, nil
}
