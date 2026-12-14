package db

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/AZURIIEAL/openscale/control-plane/internal/auth"
	"github.com/AZURIIEAL/openscale/control-plane/internal/projects"
)

func TestSetupFirstOwnerCreatesUserOrgAndMembership(t *testing.T) {
	d := newTestDB(t)
	ctx := context.Background()

	if n, err := d.CountUsers(ctx); err != nil || n != 0 {
		t.Fatalf("fresh install: %d users, %v", n, err)
	}
	u, org, err := d.SetupFirstOwner(ctx, "ada@example.com", "Ada", "hash", "Acme Data", "acme-data")
	if err != nil {
		t.Fatal(err)
	}
	if !u.IsInstanceAdmin || u.Email != "ada@example.com" || org.Slug != "acme-data" || org.Role != auth.RoleOwner {
		t.Errorf("setup returned user %+v org %+v", u, org)
	}
	if _, _, err := d.SetupFirstOwner(ctx, "bob@example.com", "Bob", "hash", "Other", "other"); !errors.Is(err, ErrConflict) {
		t.Errorf("a second setup must be refused with ErrConflict, got %v", err)
	}
}

func TestSetupAdoptsTheUpgradeDefaultOrg(t *testing.T) {
	d := newTestDB(t)
	ctx := context.Background()
	// An install from before identity: projects existed, so migration 0012
	// gave them the "default" organization. Simulate one created afterwards.
	var defaultID string
	if err := d.pool.QueryRow(ctx,
		`INSERT INTO control_plane.organizations (slug, name) VALUES ('default', 'My organization') RETURNING id::text`,
	).Scan(&defaultID); err != nil {
		t.Fatal(err)
	}
	p, err := d.CreateProject(ctx, defaultID, projects.CreateInput{Slug: "old", Name: "Old"})
	if err != nil {
		t.Fatal(err)
	}

	u, org, err := d.SetupFirstOwner(ctx, "ada@example.com", "Ada", "hash", "Acme", "acme")
	if err != nil {
		t.Fatal(err)
	}
	if org.ID != defaultID || org.Slug != "acme" || org.Name != "Acme" {
		t.Errorf("setup should rename and keep the default org, got %+v", org)
	}
	if role, err := d.ProjectRole(ctx, p.ID, u.ID); err != nil || role != auth.RoleOwner {
		t.Errorf("the owner reaches the old project: %q, %v", role, err)
	}
}

func TestProjectAccessFollowsOrgMembership(t *testing.T) {
	d := newTestDB(t)
	ctx := context.Background()
	owner, org, err := d.SetupFirstOwner(ctx, "ada@example.com", "Ada", "hash", "Acme", "acme")
	if err != nil {
		t.Fatal(err)
	}
	viewer := mustUser(t, d, "val@example.com")
	outsider := mustUser(t, d, "eve@example.com")
	if err := d.AddMember(ctx, org.ID, viewer.ID, auth.RoleViewer); err != nil {
		t.Fatal(err)
	}
	p, err := d.CreateProject(ctx, org.ID, projects.CreateInput{Slug: "sales", Name: "Sales"})
	if err != nil {
		t.Fatal(err)
	}
	if p.OrgID != org.ID {
		t.Errorf("project org = %q, want %q", p.OrgID, org.ID)
	}

	if role, _ := d.ProjectRole(ctx, p.ID, viewer.ID); role != auth.RoleViewer {
		t.Errorf("viewer role = %q", role)
	}
	if _, err := d.ProjectRole(ctx, p.ID, outsider.ID); !errors.Is(err, ErrNotFound) {
		t.Errorf("an outsider has no role: %v", err)
	}

	mine, err := d.ListProjectsForUser(ctx, viewer.ID)
	if err != nil || len(mine) != 1 || mine[0].Slug != "sales" || mine[0].Role != auth.RoleViewer || mine[0].OrgName != "Acme" {
		t.Errorf("viewer's projects = %+v, %v", mine, err)
	}
	if theirs, _ := d.ListProjectsForUser(ctx, outsider.ID); len(theirs) != 0 {
		t.Errorf("an outsider sees no projects, got %d", len(theirs))
	}
	_ = owner
}

func TestTheLastOwnerCannotBeDemotedOrRemoved(t *testing.T) {
	d := newTestDB(t)
	ctx := context.Background()
	owner, org, err := d.SetupFirstOwner(ctx, "ada@example.com", "Ada", "hash", "Acme", "acme")
	if err != nil {
		t.Fatal(err)
	}
	if err := d.UpdateMemberRole(ctx, org.ID, owner.ID, auth.RoleAdmin); !errors.Is(err, ErrConflict) {
		t.Errorf("demoting the last owner: want ErrConflict, got %v", err)
	}
	if err := d.RemoveMember(ctx, org.ID, owner.ID); !errors.Is(err, ErrConflict) {
		t.Errorf("removing the last owner: want ErrConflict, got %v", err)
	}

	second := mustUser(t, d, "bob@example.com")
	if err := d.AddMember(ctx, org.ID, second.ID, auth.RoleOwner); err != nil {
		t.Fatal(err)
	}
	if err := d.UpdateMemberRole(ctx, org.ID, owner.ID, auth.RoleAdmin); err != nil {
		t.Errorf("with a second owner, demotion is fine: %v", err)
	}
	members, err := d.ListMembers(ctx, org.ID)
	if err != nil || len(members) != 2 {
		t.Fatalf("members = %+v, %v", members, err)
	}
}

func TestSessions(t *testing.T) {
	d := newTestDB(t)
	ctx := context.Background()
	u := mustUser(t, d, "ada@example.com")

	_, hash, _ := auth.NewToken(auth.SessionTokenPrefix)
	if err := d.CreateSession(ctx, hash, u.ID, time.Now().Add(time.Hour), "test-agent", "10.0.0.1"); err != nil {
		t.Fatal(err)
	}
	got, err := d.SessionUser(ctx, hash)
	if err != nil || got.ID != u.ID || got.Email != "ada@example.com" {
		t.Fatalf("SessionUser = %+v, %v", got, err)
	}

	_, expired, _ := auth.NewToken(auth.SessionTokenPrefix)
	if err := d.CreateSession(ctx, expired, u.ID, time.Now().Add(-time.Minute), "", ""); err != nil {
		t.Fatal(err)
	}
	if _, err := d.SessionUser(ctx, expired); !errors.Is(err, ErrNotFound) {
		t.Errorf("an expired session is not found: %v", err)
	}

	if err := d.DeleteSession(ctx, hash); err != nil {
		t.Fatal(err)
	}
	if _, err := d.SessionUser(ctx, hash); !errors.Is(err, ErrNotFound) {
		t.Errorf("a logged-out session is not found: %v", err)
	}

	_, again, _ := auth.NewToken(auth.SessionTokenPrefix)
	_ = d.CreateSession(ctx, again, u.ID, time.Now().Add(time.Hour), "", "")
	if err := d.DisableUser(ctx, u.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := d.SessionUser(ctx, again); !errors.Is(err, ErrNotFound) {
		t.Errorf("a disabled user's sessions stop working: %v", err)
	}
}

func TestAPITokens(t *testing.T) {
	d := newTestDB(t)
	ctx := context.Background()
	u := mustUser(t, d, "ada@example.com")

	plain, hash, _ := auth.NewToken(auth.APITokenPrefix)
	tok, err := d.CreateAPIToken(ctx, u.ID, "laptop", hash, plain[:12], nil)
	if err != nil {
		t.Fatal(err)
	}
	if got, err := d.APITokenUser(ctx, hash); err != nil || got.ID != u.ID {
		t.Fatalf("APITokenUser = %+v, %v", got, err)
	}
	list, err := d.ListAPITokens(ctx, u.ID)
	if err != nil || len(list) != 1 || list[0].Name != "laptop" || list[0].DisplayPrefix != plain[:12] {
		t.Fatalf("ListAPITokens = %+v, %v", list, err)
	}
	other := mustUser(t, d, "eve@example.com")
	if err := d.RevokeAPIToken(ctx, other.ID, tok.ID); !errors.Is(err, ErrNotFound) {
		t.Errorf("only the token's owner revokes it: %v", err)
	}
	if err := d.RevokeAPIToken(ctx, u.ID, tok.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := d.APITokenUser(ctx, hash); !errors.Is(err, ErrNotFound) {
		t.Errorf("a revoked token is not found: %v", err)
	}
}

func TestInvitations(t *testing.T) {
	d := newTestDB(t)
	ctx := context.Background()
	owner, org, err := d.SetupFirstOwner(ctx, "ada@example.com", "Ada", "hash", "Acme", "acme")
	if err != nil {
		t.Fatal(err)
	}
	_, hash, _ := auth.NewToken(auth.LinkTokenPrefix)
	inv, err := d.CreateInvitation(ctx, org.ID, "new@example.com", auth.RoleEditor, hash, owner.ID, time.Now().Add(time.Hour))
	if err != nil {
		t.Fatal(err)
	}
	pending, err := d.ListInvitations(ctx, org.ID)
	if err != nil || len(pending) != 1 || pending[0].ID != inv.ID {
		t.Fatalf("pending = %+v, %v", pending, err)
	}
	got, err := d.GetInvitation(ctx, hash)
	if err != nil || got.OrgName != "Acme" || got.Email != "new@example.com" || got.Role != auth.RoleEditor {
		t.Fatalf("GetInvitation = %+v, %v", got, err)
	}

	newbie := mustUser(t, d, "new@example.com")
	if _, err := d.AcceptInvitation(ctx, hash, newbie.ID); err != nil {
		t.Fatal(err)
	}
	if role, err := d.OrgRole(ctx, org.ID, newbie.ID); err != nil || role != auth.RoleEditor {
		t.Errorf("after accepting: role %q, %v", role, err)
	}
	if _, err := d.AcceptInvitation(ctx, hash, newbie.ID); !errors.Is(err, ErrNotFound) {
		t.Errorf("an invitation works once: %v", err)
	}

	_, expiredHash, _ := auth.NewToken(auth.LinkTokenPrefix)
	if _, err := d.CreateInvitation(ctx, org.ID, "late@example.com", auth.RoleViewer, expiredHash, owner.ID, time.Now().Add(-time.Minute)); err != nil {
		t.Fatal(err)
	}
	if _, err := d.GetInvitation(ctx, expiredHash); !errors.Is(err, ErrNotFound) {
		t.Errorf("an expired invitation is not found: %v", err)
	}
}

func TestPasswordReset(t *testing.T) {
	d := newTestDB(t)
	ctx := context.Background()
	u := mustUser(t, d, "ada@example.com")
	_, session, _ := auth.NewToken(auth.SessionTokenPrefix)
	_ = d.CreateSession(ctx, session, u.ID, time.Now().Add(time.Hour), "", "")

	_, hash, _ := auth.NewToken(auth.LinkTokenPrefix)
	if err := d.CreatePasswordReset(ctx, u.ID, hash, u.ID, time.Now().Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	got, err := d.UsePasswordReset(ctx, hash, "new-hash")
	if err != nil || got.ID != u.ID {
		t.Fatalf("UsePasswordReset = %+v, %v", got, err)
	}
	if _, stored, err := d.GetUserByEmail(ctx, "ada@example.com"); err != nil || stored != "new-hash" {
		t.Errorf("password hash = %q, %v", stored, err)
	}
	if _, err := d.SessionUser(ctx, session); !errors.Is(err, ErrNotFound) {
		t.Errorf("a reset signs the user out everywhere: %v", err)
	}
	if _, err := d.UsePasswordReset(ctx, hash, "again"); !errors.Is(err, ErrNotFound) {
		t.Errorf("a reset link works once: %v", err)
	}
}

func TestEmailsAreUniqueIgnoringCase(t *testing.T) {
	d := newTestDB(t)
	ctx := context.Background()
	mustUser(t, d, "ada@example.com")
	if _, err := d.CreateUser(ctx, "ADA@example.com", "Ada again", "hash"); !errors.Is(err, ErrConflict) {
		t.Errorf("a second account for the same address: want ErrConflict, got %v", err)
	}
}

func TestAuditLog(t *testing.T) {
	d := newTestDB(t)
	ctx := context.Background()
	u, org, err := d.SetupFirstOwner(ctx, "ada@example.com", "Ada", "hash", "Acme", "acme")
	if err != nil {
		t.Fatal(err)
	}
	if err := d.RecordAudit(ctx, AuditEntry{OrgID: org.ID, UserID: u.ID, Action: "member.invite", Target: "new@example.com", IP: "10.0.0.1"}); err != nil {
		t.Fatal(err)
	}
	entries, err := d.ListAudit(ctx, org.ID, 10)
	if err != nil || len(entries) != 1 || entries[0].Action != "member.invite" || entries[0].UserEmail != "ada@example.com" {
		t.Fatalf("ListAudit = %+v, %v", entries, err)
	}
}

func mustUser(t *testing.T, d *DB, email string) auth.User {
	t.Helper()
	u, err := d.CreateUser(context.Background(), email, email, "hash")
	if err != nil {
		t.Fatal(err)
	}
	return u
}
