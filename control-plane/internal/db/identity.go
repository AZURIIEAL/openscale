package db

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/AZURIIEAL/openscale/control-plane/internal/auth"
)

// --- users ---

const userColumns = `u.id::text, u.email, u.name, u.is_instance_admin, u.created_at, u.last_login_at`

func scanUser(row pgx.Row) (auth.User, error) {
	var u auth.User
	err := row.Scan(&u.ID, &u.Email, &u.Name, &u.IsInstanceAdmin, &u.CreatedAt, &u.LastLoginAt)
	return u, err
}

func userErr(err error, what string) error {
	if errors.Is(err, pgx.ErrNoRows) {
		return fmt.Errorf("db: %s: %w", what, ErrNotFound)
	}
	if isUniqueViolation(err) {
		return fmt.Errorf("db: %s: %w", what, ErrConflict)
	}
	return fmt.Errorf("db: %s: %w", what, err)
}

// CountUsers is 0 until the first owner has set the install up.
func (d *DB) CountUsers(ctx context.Context) (int, error) {
	var n int
	if err := d.pool.QueryRow(ctx, `SELECT count(*) FROM control_plane.users`).Scan(&n); err != nil {
		return 0, fmt.Errorf("db: count users: %w", err)
	}
	return n, nil
}

// CreateUser adds an account; the email must already be normalised. A
// second account for the same address (in any case) is ErrConflict.
func (d *DB) CreateUser(ctx context.Context, email, name, passwordHash string) (auth.User, error) {
	return createUser(ctx, d.pool, email, name, passwordHash, false)
}

func createUser(ctx context.Context, q querier, email, name, passwordHash string, instanceAdmin bool) (auth.User, error) {
	u, err := scanUser(q.QueryRow(ctx,
		`INSERT INTO control_plane.users AS u (email, name, password_hash, is_instance_admin)
		 VALUES ($1, $2, NULLIF($3, ''), $4) RETURNING `+userColumns,
		email, name, passwordHash, instanceAdmin))
	if err != nil {
		return auth.User{}, userErr(err, "create user "+email)
	}
	return u, nil
}

// GetUser fetches an enabled user by id.
func (d *DB) GetUser(ctx context.Context, id string) (auth.User, error) {
	u, err := scanUser(d.pool.QueryRow(ctx,
		`SELECT `+userColumns+` FROM control_plane.users u WHERE u.id = $1::uuid AND u.disabled_at IS NULL`, id))
	if err != nil {
		return auth.User{}, userErr(err, "user "+id)
	}
	return u, nil
}

// GetUserByEmail returns an enabled user and their password hash ("" when
// they have none), for sign-in.
func (d *DB) GetUserByEmail(ctx context.Context, email string) (auth.User, string, error) {
	var hash *string
	var u auth.User
	err := d.pool.QueryRow(ctx,
		`SELECT `+userColumns+`, u.password_hash FROM control_plane.users u
		  WHERE lower(u.email) = lower($1) AND u.disabled_at IS NULL`, email,
	).Scan(&u.ID, &u.Email, &u.Name, &u.IsInstanceAdmin, &u.CreatedAt, &u.LastLoginAt, &hash)
	if err != nil {
		return auth.User{}, "", userErr(err, "user "+email)
	}
	if hash == nil {
		return u, "", nil
	}
	return u, *hash, nil
}

// TouchLogin records a successful sign-in.
func (d *DB) TouchLogin(ctx context.Context, userID string) error {
	_, err := d.pool.Exec(ctx, `UPDATE control_plane.users SET last_login_at = now() WHERE id = $1::uuid`, userID)
	return err
}

// UpdateUserName renames a user.
func (d *DB) UpdateUserName(ctx context.Context, userID, name string) (auth.User, error) {
	u, err := scanUser(d.pool.QueryRow(ctx,
		`UPDATE control_plane.users AS u SET name = $2 WHERE u.id = $1::uuid RETURNING `+userColumns, userID, name))
	if err != nil {
		return auth.User{}, userErr(err, "rename user")
	}
	return u, nil
}

// SetPassword replaces a user's password and ends every session but keep
// (the hash of the session making the change, "" for none).
func (d *DB) SetPassword(ctx context.Context, userID, passwordHash, keepSession string) error {
	tx, err := d.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("db: set password: %w", err)
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	if _, err := tx.Exec(ctx, `UPDATE control_plane.users SET password_hash = $2 WHERE id = $1::uuid`, userID, passwordHash); err != nil {
		return fmt.Errorf("db: set password: %w", err)
	}
	if _, err := tx.Exec(ctx, `DELETE FROM control_plane.sessions WHERE user_id = $1::uuid AND token_hash <> $2`, userID, keepSession); err != nil {
		return fmt.Errorf("db: end sessions: %w", err)
	}
	return tx.Commit(ctx)
}

// DisableUser blocks sign-in and ends the user's sessions and tokens.
func (d *DB) DisableUser(ctx context.Context, userID string) error {
	tx, err := d.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("db: disable user: %w", err)
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	if _, err := tx.Exec(ctx, `UPDATE control_plane.users SET disabled_at = now() WHERE id = $1::uuid`, userID); err != nil {
		return fmt.Errorf("db: disable user: %w", err)
	}
	if _, err := tx.Exec(ctx, `DELETE FROM control_plane.sessions WHERE user_id = $1::uuid`, userID); err != nil {
		return fmt.Errorf("db: end sessions: %w", err)
	}
	if _, err := tx.Exec(ctx, `UPDATE control_plane.api_tokens SET revoked_at = now() WHERE user_id = $1::uuid AND revoked_at IS NULL`, userID); err != nil {
		return fmt.Errorf("db: revoke tokens: %w", err)
	}
	return tx.Commit(ctx)
}

// --- organizations and memberships ---

// querier is what both a pool and a transaction offer.
type querier interface {
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

// SetupFirstOwner creates the install's first user (an instance admin) and
// makes them owner of an organization: the upgrade's "default" one when it
// exists (renamed to orgName/orgSlug), else a new one. Refused with
// ErrConflict once any user exists, so it can only ever run once.
func (d *DB) SetupFirstOwner(ctx context.Context, email, name, passwordHash, orgName, orgSlug string) (auth.User, auth.Org, error) {
	tx, err := d.pool.Begin(ctx)
	if err != nil {
		return auth.User{}, auth.Org{}, fmt.Errorf("db: setup: %w", err)
	}
	defer tx.Rollback(ctx) //nolint:errcheck

	// Serialise concurrent setup attempts on one lock for the transaction.
	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtext('openscale.setup'))`); err != nil {
		return auth.User{}, auth.Org{}, fmt.Errorf("db: setup lock: %w", err)
	}
	var users int
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM control_plane.users`).Scan(&users); err != nil {
		return auth.User{}, auth.Org{}, fmt.Errorf("db: setup: %w", err)
	}
	if users > 0 {
		return auth.User{}, auth.Org{}, fmt.Errorf("db: setup already done: %w", ErrConflict)
	}

	u, err := createUser(ctx, tx, email, name, passwordHash, true)
	if err != nil {
		return auth.User{}, auth.Org{}, err
	}
	org, err := scanOrg(tx.QueryRow(ctx,
		`UPDATE control_plane.organizations SET slug = $1, name = $2
		  WHERE slug = 'default' AND NOT EXISTS (SELECT 1 FROM control_plane.memberships m WHERE m.org_id = id)
		 RETURNING id::text, slug, name, 'owner', created_at`, orgSlug, orgName))
	if errors.Is(err, pgx.ErrNoRows) {
		org, err = insertOrg(ctx, tx, orgName, orgSlug)
	}
	if err != nil {
		return auth.User{}, auth.Org{}, userErr(err, "setup organization")
	}
	if _, err := tx.Exec(ctx,
		`INSERT INTO control_plane.memberships (org_id, user_id, role) VALUES ($1::uuid, $2::uuid, 'owner')`, org.ID, u.ID); err != nil {
		return auth.User{}, auth.Org{}, fmt.Errorf("db: setup membership: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return auth.User{}, auth.Org{}, fmt.Errorf("db: setup: %w", err)
	}
	org.Role = auth.RoleOwner
	return u, org, nil
}

func scanOrg(row pgx.Row) (auth.Org, error) {
	var o auth.Org
	var role string
	err := row.Scan(&o.ID, &o.Slug, &o.Name, &role, &o.CreatedAt)
	o.Role = auth.Role(role)
	return o, err
}

func insertOrg(ctx context.Context, q querier, name, slug string) (auth.Org, error) {
	return scanOrg(q.QueryRow(ctx,
		`INSERT INTO control_plane.organizations (slug, name) VALUES ($1, $2)
		 RETURNING id::text, slug, name, '', created_at`, slug, name))
}

// CreateOrg creates an organization owned by userID.
func (d *DB) CreateOrg(ctx context.Context, userID, name, slug string) (auth.Org, error) {
	tx, err := d.pool.Begin(ctx)
	if err != nil {
		return auth.Org{}, fmt.Errorf("db: create org: %w", err)
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	org, err := insertOrg(ctx, tx, name, slug)
	if err != nil {
		return auth.Org{}, userErr(err, "create organization "+slug)
	}
	if _, err := tx.Exec(ctx,
		`INSERT INTO control_plane.memberships (org_id, user_id, role) VALUES ($1::uuid, $2::uuid, 'owner')`, org.ID, userID); err != nil {
		return auth.Org{}, fmt.Errorf("db: create org membership: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return auth.Org{}, fmt.Errorf("db: create org: %w", err)
	}
	org.Role = auth.RoleOwner
	return org, nil
}

// ListUserOrgs returns the organizations userID belongs to, with their role.
func (d *DB) ListUserOrgs(ctx context.Context, userID string) ([]auth.Org, error) {
	rows, err := d.pool.Query(ctx,
		`SELECT o.id::text, o.slug, o.name, m.role, o.created_at
		   FROM control_plane.organizations o JOIN control_plane.memberships m ON m.org_id = o.id
		  WHERE m.user_id = $1::uuid ORDER BY o.created_at, o.slug`, userID)
	if err != nil {
		return nil, fmt.Errorf("db: list orgs: %w", err)
	}
	defer rows.Close()
	out := []auth.Org{}
	for rows.Next() {
		o, err := scanOrg(rows)
		if err != nil {
			return nil, fmt.Errorf("db: scan org: %w", err)
		}
		out = append(out, o)
	}
	return out, rows.Err()
}

// GetOrgForUser resolves an organization by id or slug, as userID sees it:
// ErrNotFound unless they are a member.
func (d *DB) GetOrgForUser(ctx context.Context, idOrSlug, userID string) (auth.Org, error) {
	org, err := scanOrg(d.pool.QueryRow(ctx,
		`SELECT o.id::text, o.slug, o.name, m.role, o.created_at
		   FROM control_plane.organizations o JOIN control_plane.memberships m ON m.org_id = o.id
		  WHERE (o.slug = $1 OR o.id::text = $1) AND m.user_id = $2::uuid`, idOrSlug, userID))
	if err != nil {
		return auth.Org{}, userErr(err, "organization "+idOrSlug)
	}
	return org, nil
}

// OrgRole is userID's role in orgID, ErrNotFound for a non-member.
func (d *DB) OrgRole(ctx context.Context, orgID, userID string) (auth.Role, error) {
	var role string
	err := d.pool.QueryRow(ctx,
		`SELECT role FROM control_plane.memberships WHERE org_id = $1::uuid AND user_id = $2::uuid`, orgID, userID).Scan(&role)
	if err != nil {
		return "", userErr(err, "membership")
	}
	return auth.Role(role), nil
}

// ProjectRole is userID's role in the organization owning projectID.
func (d *DB) ProjectRole(ctx context.Context, projectID, userID string) (auth.Role, error) {
	var role string
	err := d.pool.QueryRow(ctx,
		`SELECT m.role FROM control_plane.projects p
		   JOIN control_plane.memberships m ON m.org_id = p.org_id
		  WHERE p.id = $1::uuid AND m.user_id = $2::uuid`, projectID, userID).Scan(&role)
	if err != nil {
		return "", userErr(err, "project membership")
	}
	return auth.Role(role), nil
}

// AddMember adds userID to orgID with role (or changes their role).
func (d *DB) AddMember(ctx context.Context, orgID, userID string, role auth.Role) error {
	_, err := d.pool.Exec(ctx,
		`INSERT INTO control_plane.memberships (org_id, user_id, role) VALUES ($1::uuid, $2::uuid, $3)
		 ON CONFLICT (org_id, user_id) DO UPDATE SET role = EXCLUDED.role`, orgID, userID, string(role))
	if err != nil {
		return fmt.Errorf("db: add member: %w", err)
	}
	return nil
}

// ListMembers returns orgID's members, owners first.
func (d *DB) ListMembers(ctx context.Context, orgID string) ([]auth.Member, error) {
	rows, err := d.pool.Query(ctx,
		`SELECT u.id::text, u.email, u.name, m.role, m.created_at, u.last_login_at, u.disabled_at IS NOT NULL
		   FROM control_plane.memberships m JOIN control_plane.users u ON u.id = m.user_id
		  WHERE m.org_id = $1::uuid
		  ORDER BY array_position(ARRAY['owner','admin','editor','viewer'], m.role), lower(u.email)`, orgID)
	if err != nil {
		return nil, fmt.Errorf("db: list members: %w", err)
	}
	defer rows.Close()
	out := []auth.Member{}
	for rows.Next() {
		var m auth.Member
		var role string
		if err := rows.Scan(&m.UserID, &m.Email, &m.Name, &role, &m.JoinedAt, &m.LastLoginAt, &m.Disabled); err != nil {
			return nil, fmt.Errorf("db: scan member: %w", err)
		}
		m.Role = auth.Role(role)
		out = append(out, m)
	}
	return out, rows.Err()
}

// ErrLastOwner keeps every organization with at least one owner. It wraps
// ErrConflict.
var ErrLastOwner = fmt.Errorf("an organization needs at least one owner: %w", ErrConflict)

// changeMember runs fn in a transaction after checking that it would not
// leave orgID without an owner. The membership row is locked so two
// concurrent demotions can't both pass the check.
func (d *DB) changeMember(ctx context.Context, orgID, userID string, losesOwner bool, fn func(pgx.Tx) (int64, error)) error {
	tx, err := d.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("db: change member: %w", err)
	}
	defer tx.Rollback(ctx) //nolint:errcheck

	var current string
	err = tx.QueryRow(ctx,
		`SELECT role FROM control_plane.memberships WHERE org_id = $1::uuid AND user_id = $2::uuid FOR UPDATE`,
		orgID, userID).Scan(&current)
	if err != nil {
		return userErr(err, "member")
	}
	if current == string(auth.RoleOwner) && losesOwner {
		var owners int
		if err := tx.QueryRow(ctx,
			`SELECT count(*) FROM (SELECT 1 FROM control_plane.memberships WHERE org_id = $1::uuid AND role = 'owner' FOR UPDATE) o`,
			orgID).Scan(&owners); err != nil {
			return fmt.Errorf("db: count owners: %w", err)
		}
		if owners <= 1 {
			return ErrLastOwner
		}
	}
	if _, err := fn(tx); err != nil {
		return fmt.Errorf("db: change member: %w", err)
	}
	return tx.Commit(ctx)
}

// UpdateMemberRole changes a member's role; ErrConflict when it would
// demote the organization's last owner.
func (d *DB) UpdateMemberRole(ctx context.Context, orgID, userID string, role auth.Role) error {
	return d.changeMember(ctx, orgID, userID, role != auth.RoleOwner, func(tx pgx.Tx) (int64, error) {
		tag, err := tx.Exec(ctx,
			`UPDATE control_plane.memberships SET role = $3 WHERE org_id = $1::uuid AND user_id = $2::uuid`,
			orgID, userID, string(role))
		return tag.RowsAffected(), err
	})
}

// RemoveMember takes userID out of orgID; ErrConflict for the last owner.
func (d *DB) RemoveMember(ctx context.Context, orgID, userID string) error {
	return d.changeMember(ctx, orgID, userID, true, func(tx pgx.Tx) (int64, error) {
		tag, err := tx.Exec(ctx,
			`DELETE FROM control_plane.memberships WHERE org_id = $1::uuid AND user_id = $2::uuid`, orgID, userID)
		return tag.RowsAffected(), err
	})
}

// --- sessions ---

// CreateSession stores a session by its token hash.
func (d *DB) CreateSession(ctx context.Context, tokenHash, userID string, expires time.Time, userAgent, ip string) error {
	_, err := d.pool.Exec(ctx,
		`INSERT INTO control_plane.sessions (token_hash, user_id, expires_at, user_agent, ip)
		 VALUES ($1, $2::uuid, $3, $4, $5)`, tokenHash, userID, expires, userAgent, ip)
	if err != nil {
		return fmt.Errorf("db: create session: %w", err)
	}
	return nil
}

// SessionUser returns the enabled user behind an unexpired session, and
// notes the session was seen (at most once a minute, to spare writes).
func (d *DB) SessionUser(ctx context.Context, tokenHash string) (auth.User, error) {
	u, err := scanUser(d.pool.QueryRow(ctx,
		`WITH s AS (
		   UPDATE control_plane.sessions SET last_seen_at = now()
		    WHERE token_hash = $1 AND expires_at > now()
		      AND last_seen_at < now() - interval '1 minute'
		   RETURNING user_id)
		 SELECT `+userColumns+` FROM control_plane.sessions ss
		   JOIN control_plane.users u ON u.id = ss.user_id
		  WHERE ss.token_hash = $1 AND ss.expires_at > now() AND u.disabled_at IS NULL`, tokenHash))
	if err != nil {
		return auth.User{}, userErr(err, "session")
	}
	return u, nil
}

// DeleteSession ends one session (sign out).
func (d *DB) DeleteSession(ctx context.Context, tokenHash string) error {
	_, err := d.pool.Exec(ctx, `DELETE FROM control_plane.sessions WHERE token_hash = $1`, tokenHash)
	return err
}

// DeleteExpiredSessions removes sessions past their expiry.
func (d *DB) DeleteExpiredSessions(ctx context.Context) (int64, error) {
	tag, err := d.pool.Exec(ctx, `DELETE FROM control_plane.sessions WHERE expires_at <= now()`)
	if err != nil {
		return 0, fmt.Errorf("db: delete expired sessions: %w", err)
	}
	return tag.RowsAffected(), nil
}

// --- API tokens ---

// CreateAPIToken stores a token by its hash.
func (d *DB) CreateAPIToken(ctx context.Context, userID, name, tokenHash, displayPrefix string, expires *time.Time) (auth.APIToken, error) {
	var t auth.APIToken
	err := d.pool.QueryRow(ctx,
		`INSERT INTO control_plane.api_tokens (user_id, name, token_hash, display_prefix, expires_at)
		 VALUES ($1::uuid, $2, $3, $4, $5)
		 RETURNING id::text, name, display_prefix, created_at, last_used_at, expires_at`,
		userID, name, tokenHash, displayPrefix, expires,
	).Scan(&t.ID, &t.Name, &t.DisplayPrefix, &t.CreatedAt, &t.LastUsedAt, &t.ExpiresAt)
	if err != nil {
		return auth.APIToken{}, fmt.Errorf("db: create api token: %w", err)
	}
	return t, nil
}

// ListAPITokens returns userID's live tokens, newest first.
func (d *DB) ListAPITokens(ctx context.Context, userID string) ([]auth.APIToken, error) {
	rows, err := d.pool.Query(ctx,
		`SELECT id::text, name, display_prefix, created_at, last_used_at, expires_at
		   FROM control_plane.api_tokens
		  WHERE user_id = $1::uuid AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now())
		  ORDER BY created_at DESC`, userID)
	if err != nil {
		return nil, fmt.Errorf("db: list api tokens: %w", err)
	}
	defer rows.Close()
	out := []auth.APIToken{}
	for rows.Next() {
		var t auth.APIToken
		if err := rows.Scan(&t.ID, &t.Name, &t.DisplayPrefix, &t.CreatedAt, &t.LastUsedAt, &t.ExpiresAt); err != nil {
			return nil, fmt.Errorf("db: scan api token: %w", err)
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

// RevokeAPIToken revokes one of userID's tokens.
func (d *DB) RevokeAPIToken(ctx context.Context, userID, tokenID string) error {
	tag, err := d.pool.Exec(ctx,
		`UPDATE control_plane.api_tokens SET revoked_at = now()
		  WHERE id::text = $2 AND user_id = $1::uuid AND revoked_at IS NULL`, userID, tokenID)
	if err != nil {
		return fmt.Errorf("db: revoke api token: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return fmt.Errorf("db: api token %q: %w", tokenID, ErrNotFound)
	}
	return nil
}

// APITokenUser returns the enabled user behind a live token and records its use.
func (d *DB) APITokenUser(ctx context.Context, tokenHash string) (auth.User, error) {
	u, err := scanUser(d.pool.QueryRow(ctx,
		`WITH t AS (
		   UPDATE control_plane.api_tokens SET last_used_at = now()
		    WHERE token_hash = $1 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now())
		   RETURNING user_id)
		 SELECT `+userColumns+` FROM t JOIN control_plane.users u ON u.id = t.user_id
		  WHERE u.disabled_at IS NULL`, tokenHash))
	if err != nil {
		return auth.User{}, userErr(err, "api token")
	}
	return u, nil
}

// --- invitations ---

const invitationColumns = `i.id::text, i.org_id::text, o.name, i.email, i.role, i.created_at, i.expires_at`

func scanInvitation(row pgx.Row) (auth.Invitation, error) {
	var inv auth.Invitation
	var role string
	err := row.Scan(&inv.ID, &inv.OrgID, &inv.OrgName, &inv.Email, &role, &inv.CreatedAt, &inv.ExpiresAt)
	inv.Role = auth.Role(role)
	return inv, err
}

// CreateInvitation stores an invitation by its link token's hash.
func (d *DB) CreateInvitation(ctx context.Context, orgID, email string, role auth.Role, tokenHash, invitedBy string, expires time.Time) (auth.Invitation, error) {
	inv, err := scanInvitation(d.pool.QueryRow(ctx,
		`WITH i AS (
		   INSERT INTO control_plane.invitations (org_id, email, role, token_hash, invited_by, expires_at)
		   VALUES ($1::uuid, $2, $3, $4, $5::uuid, $6) RETURNING *)
		 SELECT `+invitationColumns+` FROM i JOIN control_plane.organizations o ON o.id = i.org_id`,
		orgID, email, string(role), tokenHash, invitedBy, expires))
	if err != nil {
		return auth.Invitation{}, fmt.Errorf("db: create invitation: %w", err)
	}
	return inv, nil
}

const pendingInvitation = `i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > now()`

// ListInvitations returns orgID's pending invitations, newest first.
func (d *DB) ListInvitations(ctx context.Context, orgID string) ([]auth.Invitation, error) {
	rows, err := d.pool.Query(ctx,
		`SELECT `+invitationColumns+` FROM control_plane.invitations i
		   JOIN control_plane.organizations o ON o.id = i.org_id
		  WHERE i.org_id = $1::uuid AND `+pendingInvitation+` ORDER BY i.created_at DESC`, orgID)
	if err != nil {
		return nil, fmt.Errorf("db: list invitations: %w", err)
	}
	defer rows.Close()
	out := []auth.Invitation{}
	for rows.Next() {
		inv, err := scanInvitation(rows)
		if err != nil {
			return nil, fmt.Errorf("db: scan invitation: %w", err)
		}
		out = append(out, inv)
	}
	return out, rows.Err()
}

// GetInvitation looks up a pending invitation by its link token's hash.
func (d *DB) GetInvitation(ctx context.Context, tokenHash string) (auth.Invitation, error) {
	inv, err := scanInvitation(d.pool.QueryRow(ctx,
		`SELECT `+invitationColumns+` FROM control_plane.invitations i
		   JOIN control_plane.organizations o ON o.id = i.org_id
		  WHERE i.token_hash = $1 AND `+pendingInvitation, tokenHash))
	if err != nil {
		return auth.Invitation{}, userErr(err, "invitation")
	}
	return inv, nil
}

// RevokeInvitation withdraws one of orgID's pending invitations.
func (d *DB) RevokeInvitation(ctx context.Context, orgID, id string) error {
	tag, err := d.pool.Exec(ctx,
		`UPDATE control_plane.invitations i SET revoked_at = now()
		  WHERE i.org_id = $1::uuid AND i.id::text = $2 AND `+pendingInvitation, orgID, id)
	if err != nil {
		return fmt.Errorf("db: revoke invitation: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return fmt.Errorf("db: invitation %q: %w", id, ErrNotFound)
	}
	return nil
}

// AcceptInvitation marks a pending invitation used and makes userID a
// member with its role. Someone already in the organization keeps their
// current role. ErrNotFound for a used, revoked or expired link.
func (d *DB) AcceptInvitation(ctx context.Context, tokenHash, userID string) (auth.Invitation, error) {
	tx, err := d.pool.Begin(ctx)
	if err != nil {
		return auth.Invitation{}, fmt.Errorf("db: accept invitation: %w", err)
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	inv, err := scanInvitation(tx.QueryRow(ctx,
		`WITH i AS (
		   UPDATE control_plane.invitations i SET accepted_at = now()
		    WHERE i.token_hash = $1 AND `+pendingInvitation+` RETURNING *)
		 SELECT `+invitationColumns+` FROM i JOIN control_plane.organizations o ON o.id = i.org_id`, tokenHash))
	if err != nil {
		return auth.Invitation{}, userErr(err, "invitation")
	}
	if _, err := tx.Exec(ctx,
		`INSERT INTO control_plane.memberships (org_id, user_id, role) VALUES ($1::uuid, $2::uuid, $3)
		 ON CONFLICT (org_id, user_id) DO NOTHING`, inv.OrgID, userID, string(inv.Role)); err != nil {
		return auth.Invitation{}, fmt.Errorf("db: accept invitation membership: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return auth.Invitation{}, fmt.Errorf("db: accept invitation: %w", err)
	}
	return inv, nil
}

// --- password resets ---

// CreatePasswordReset stores a one-time reset link for userID.
func (d *DB) CreatePasswordReset(ctx context.Context, userID, tokenHash, createdBy string, expires time.Time) error {
	_, err := d.pool.Exec(ctx,
		`INSERT INTO control_plane.password_resets (token_hash, user_id, created_by, expires_at)
		 VALUES ($1, $2::uuid, NULLIF($3, '')::uuid, $4)`, tokenHash, userID, createdBy, expires)
	if err != nil {
		return fmt.Errorf("db: create password reset: %w", err)
	}
	return nil
}

// UsePasswordReset sets a new password through an unused, unexpired link,
// ends all the user's sessions and returns the user.
func (d *DB) UsePasswordReset(ctx context.Context, tokenHash, passwordHash string) (auth.User, error) {
	tx, err := d.pool.Begin(ctx)
	if err != nil {
		return auth.User{}, fmt.Errorf("db: use password reset: %w", err)
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	var userID string
	err = tx.QueryRow(ctx,
		`UPDATE control_plane.password_resets SET used_at = now()
		  WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now() RETURNING user_id::text`, tokenHash).Scan(&userID)
	if err != nil {
		return auth.User{}, userErr(err, "password reset")
	}
	u, err := scanUser(tx.QueryRow(ctx,
		`UPDATE control_plane.users AS u SET password_hash = $2
		  WHERE u.id = $1::uuid AND u.disabled_at IS NULL RETURNING `+userColumns, userID, passwordHash))
	if err != nil {
		return auth.User{}, userErr(err, "password reset user")
	}
	if _, err := tx.Exec(ctx, `DELETE FROM control_plane.sessions WHERE user_id = $1::uuid`, userID); err != nil {
		return auth.User{}, fmt.Errorf("db: end sessions: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return auth.User{}, fmt.Errorf("db: use password reset: %w", err)
	}
	return u, nil
}

// --- audit log ---

// AuditEntry is one row of the audit log.
type AuditEntry struct {
	At        time.Time      `json:"at"`
	OrgID     string         `json:"orgId,omitempty"`
	UserID    string         `json:"userId,omitempty"`
	UserEmail string         `json:"userEmail,omitempty"`
	Action    string         `json:"action"`
	Target    string         `json:"target"`
	Details   map[string]any `json:"details,omitempty"`
	IP        string         `json:"ip,omitempty"`
}

// RecordAudit appends an entry. Empty OrgID/UserID are stored as NULL.
func (d *DB) RecordAudit(ctx context.Context, e AuditEntry) error {
	details, _ := json.Marshal(e.Details)
	if e.Details == nil {
		details = []byte("{}")
	}
	_, err := d.pool.Exec(ctx,
		`INSERT INTO control_plane.audit_log (org_id, user_id, action, target, details, ip)
		 VALUES (NULLIF($1, '')::uuid, NULLIF($2, '')::uuid, $3, $4, $5::jsonb, $6)`,
		e.OrgID, e.UserID, e.Action, e.Target, details, e.IP)
	if err != nil {
		return fmt.Errorf("db: record audit: %w", err)
	}
	return nil
}

// ListAudit returns orgID's latest entries, newest first.
func (d *DB) ListAudit(ctx context.Context, orgID string, limit int) ([]AuditEntry, error) {
	rows, err := d.pool.Query(ctx,
		`SELECT a.at, coalesce(a.org_id::text, ''), coalesce(a.user_id::text, ''), coalesce(u.email, ''),
		        a.action, a.target, a.details, a.ip
		   FROM control_plane.audit_log a LEFT JOIN control_plane.users u ON u.id = a.user_id
		  WHERE a.org_id = $1::uuid ORDER BY a.at DESC, a.id DESC LIMIT $2`, orgID, limit)
	if err != nil {
		return nil, fmt.Errorf("db: list audit: %w", err)
	}
	defer rows.Close()
	out := []AuditEntry{}
	for rows.Next() {
		var e AuditEntry
		var details []byte
		if err := rows.Scan(&e.At, &e.OrgID, &e.UserID, &e.UserEmail, &e.Action, &e.Target, &details, &e.IP); err != nil {
			return nil, fmt.Errorf("db: scan audit: %w", err)
		}
		_ = json.Unmarshal(details, &e.Details)
		out = append(out, e)
	}
	return out, rows.Err()
}
