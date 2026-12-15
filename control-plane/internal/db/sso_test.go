package db

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/AZURIIEAL/openscale/control-plane/internal/auth"
)

func TestSSOSignInLinksAnExistingAccount(t *testing.T) {
	d := newTestDB(t)
	ctx := context.Background()
	u, _, err := d.SetupFirstOwner(ctx, "ada@example.com", "Ada", "hash", "Acme", "acme")
	if err != nil {
		t.Fatal(err)
	}

	got, err := d.SSOSignIn(ctx, "github", "42", "Ada@Example.com", "Ada L")
	if err != nil || got.ID != u.ID {
		t.Fatalf("by email: %+v %v", got, err)
	}
	// Linked now: the provider's id finds them even after their email changes there.
	got, err = d.SSOSignIn(ctx, "github", "42", "ada@new-address.com", "Ada L")
	if err != nil || got.ID != u.ID {
		t.Fatalf("by link: %+v %v", got, err)
	}
	ids, err := d.ListUserIdentities(ctx, u.ID)
	if err != nil || len(ids) != 1 || ids[0].Provider != "github" || ids[0].Email != "ada@new-address.com" {
		t.Errorf("identities = %+v %v", ids, err)
	}

	// A disabled account can't come back in through its link.
	if err := d.DisableUser(ctx, u.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := d.SSOSignIn(ctx, "github", "42", "ada@example.com", "Ada"); !errors.Is(err, ErrNotFound) {
		t.Errorf("disabled: %v", err)
	}
}

func TestSSOSignInJoinsThroughPendingInvitations(t *testing.T) {
	d := newTestDB(t)
	ctx := context.Background()
	owner, org, _ := d.SetupFirstOwner(ctx, "ada@example.com", "Ada", "hash", "Acme", "acme")
	org2, _ := d.CreateOrg(ctx, owner.ID, "Beta", "beta")
	week := time.Now().Add(7 * 24 * time.Hour)
	if _, err := d.CreateInvitation(ctx, org.ID, "bob@example.com", auth.RoleEditor, "h1", owner.ID, week); err != nil {
		t.Fatal(err)
	}
	if _, err := d.CreateInvitation(ctx, org2.ID, "bob@example.com", auth.RoleViewer, "h2", owner.ID, week); err != nil {
		t.Fatal(err)
	}
	// Expired and revoked invitations don't count.
	if _, err := d.CreateInvitation(ctx, org.ID, "eve@example.com", auth.RoleViewer, "h3", owner.ID, time.Now().Add(-time.Hour)); err != nil {
		t.Fatal(err)
	}

	bob, err := d.SSOSignIn(ctx, "google", "g-1", "BOB@example.com", "Bob")
	if err != nil || bob.Email != "bob@example.com" || bob.Name != "Bob" {
		t.Fatalf("bob = %+v %v", bob, err)
	}
	if role, _ := d.OrgRole(ctx, org.ID, bob.ID); role != auth.RoleEditor {
		t.Errorf("acme role = %s", role)
	}
	if role, _ := d.OrgRole(ctx, org2.ID, bob.ID); role != auth.RoleViewer {
		t.Errorf("beta role = %s", role)
	}
	if inv, _ := d.ListInvitations(ctx, org.ID); len(inv) != 0 {
		t.Errorf("invitations left pending: %+v", inv)
	}
	if _, hash, _ := d.GetUserByEmail(ctx, "bob@example.com"); hash != "" {
		t.Error("an SSO account has no password")
	}

	if _, err := d.SSOSignIn(ctx, "google", "g-2", "eve@example.com", "Eve"); !errors.Is(err, ErrNotFound) {
		t.Errorf("expired invitation only: %v", err)
	}
	if _, err := d.SSOSignIn(ctx, "google", "g-3", "stranger@example.com", "S"); !errors.Is(err, ErrNotFound) {
		t.Errorf("stranger: %v", err)
	}
}
