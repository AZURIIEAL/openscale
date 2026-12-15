package db

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"

	"github.com/AZURIIEAL/openscale/control-plane/internal/auth"
)

// SignUp creates an account for someone who arrived on their own (where
// the install allows it). With pending invitations for the email they
// join those organizations; otherwise they get a new one, orgName, as its
// owner (its slug gets a short suffix when orgSlug is taken). An existing
// account for the email is ErrConflict. passwordHash may be "" (signed up
// through GitHub or Google).
func (d *DB) SignUp(ctx context.Context, email, name, passwordHash, orgName, orgSlug string) (auth.User, []auth.Org, error) {
	email = auth.NormalizeEmail(email)
	tx, err := d.pool.Begin(ctx)
	if err != nil {
		return auth.User{}, nil, fmt.Errorf("db: sign up: %w", err)
	}
	defer tx.Rollback(ctx) //nolint:errcheck

	u, err := createUser(ctx, tx, email, name, passwordHash, false)
	if err != nil {
		return auth.User{}, nil, err
	}
	grants, err := claimInvitations(ctx, tx, email)
	if err != nil {
		return auth.User{}, nil, err
	}
	if len(grants) == 0 {
		org, err := insertOrgUnique(ctx, tx, orgName, orgSlug)
		if err != nil {
			return auth.User{}, nil, err
		}
		grants = []grant{{org: org.ID, role: string(auth.RoleOwner)}}
	}
	if err := addMemberships(ctx, tx, u.ID, grants); err != nil {
		return auth.User{}, nil, err
	}
	rows, err := tx.Query(ctx,
		`SELECT o.id::text, o.slug, o.name, m.role, o.created_at
		   FROM control_plane.memberships m JOIN control_plane.organizations o ON o.id = m.org_id
		  WHERE m.user_id = $1::uuid ORDER BY o.name`, u.ID)
	if err != nil {
		return auth.User{}, nil, fmt.Errorf("db: sign up orgs: %w", err)
	}
	var orgs []auth.Org
	for rows.Next() {
		o, err := scanOrg(rows)
		if err != nil {
			rows.Close()
			return auth.User{}, nil, fmt.Errorf("db: sign up orgs: %w", err)
		}
		orgs = append(orgs, o)
	}
	rows.Close()
	if err := commit(ctx, tx); err != nil {
		return auth.User{}, nil, err
	}
	return u, orgs, nil
}

// insertOrgUnique inserts an organization, adding a random suffix to slug
// while it is taken.
func insertOrgUnique(ctx context.Context, tx pgx.Tx, name, slug string) (auth.Org, error) {
	candidate := slug
	for range 6 {
		org, err := scanOrg(tx.QueryRow(ctx,
			`INSERT INTO control_plane.organizations (slug, name) VALUES ($1, $2)
			 ON CONFLICT (slug) DO NOTHING RETURNING id::text, slug, name, '', created_at`, candidate, name))
		if err == nil {
			return org, nil
		}
		if !errors.Is(err, pgx.ErrNoRows) {
			return auth.Org{}, fmt.Errorf("db: create organization: %w", err)
		}
		b := make([]byte, 2)
		_, _ = rand.Read(b)
		candidate = slug + "-" + hex.EncodeToString(b)
	}
	return auth.Org{}, fmt.Errorf("db: no free slug for %q: %w", slug, ErrConflict)
}
