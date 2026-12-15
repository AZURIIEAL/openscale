package db

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/AZURIIEAL/openscale/control-plane/internal/auth"
)

func TestSignUpGivesANewPersonTheirOwnOrganization(t *testing.T) {
	d := newTestDB(t)
	ctx := context.Background()
	if _, _, err := d.SetupFirstOwner(ctx, "ada@example.com", "Ada", "hash", "Acme", "acme"); err != nil {
		t.Fatal(err)
	}

	u, orgs, err := d.SignUp(ctx, "Cy@Example.com", "Cy", "hash", "Acme", "acme")
	if err != nil {
		t.Fatal(err)
	}
	if u.Email != "cy@example.com" || u.IsInstanceAdmin {
		t.Errorf("user = %+v", u)
	}
	if len(orgs) != 1 || orgs[0].Role != auth.RoleOwner || orgs[0].Name != "Acme" || orgs[0].Slug == "acme" || !strings.HasPrefix(orgs[0].Slug, "acme-") {
		t.Errorf("a taken slug gets a suffix; orgs = %+v", orgs)
	}
	if _, _, err := d.SignUp(ctx, "cy@example.com", "Cy again", "hash", "Other", "other"); !errors.Is(err, ErrConflict) {
		t.Errorf("same email twice: %v", err)
	}
}

func TestSignUpWithAnInvitationJoinsInstead(t *testing.T) {
	d := newTestDB(t)
	ctx := context.Background()
	owner, org, _ := d.SetupFirstOwner(ctx, "ada@example.com", "Ada", "hash", "Acme", "acme")
	if _, err := d.CreateInvitation(ctx, org.ID, "dee@example.com", auth.RoleEditor, "h1", owner.ID, time.Now().Add(time.Hour)); err != nil {
		t.Fatal(err)
	}
	u, orgs, err := d.SignUp(ctx, "dee@example.com", "Dee", "hash", "Dee's org", "dee-s-org")
	if err != nil {
		t.Fatal(err)
	}
	if len(orgs) != 1 || orgs[0].ID != org.ID || orgs[0].Role != auth.RoleEditor {
		t.Errorf("orgs = %+v", orgs)
	}
	if mine, _ := d.ListUserOrgs(ctx, u.ID); len(mine) != 1 {
		t.Errorf("no extra organization expected: %+v", mine)
	}
}

func TestLinkIdentity(t *testing.T) {
	d := newTestDB(t)
	ctx := context.Background()
	u, _, _ := d.SetupFirstOwner(ctx, "ada@example.com", "Ada", "hash", "Acme", "acme")
	if err := d.LinkIdentity(ctx, "google", "g-9", u.ID, "ada@example.com"); err != nil {
		t.Fatal(err)
	}
	got, err := d.SSOSignIn(ctx, "google", "g-9", "changed@example.com", "Ada")
	if err != nil || got.ID != u.ID {
		t.Errorf("linked sign-in: %+v %v", got, err)
	}
}
