package db

import (
	"context"
	"testing"
	"time"

	"github.com/AZURIIEAL/openscale/control-plane/internal/auth"
)

func TestCountPaidSeats(t *testing.T) {
	d := newTestDB(t)
	ctx := context.Background()
	owner, org, _ := d.SetupFirstOwner(ctx, "ada@example.com", "Ada", "hash", "Acme", "acme")
	org2, _ := d.CreateOrg(ctx, owner.ID, "Beta", "beta")
	count := func(extra string) int {
		t.Helper()
		n, err := d.CountPaidSeats(ctx, extra)
		if err != nil {
			t.Fatal(err)
		}
		return n
	}
	if n := count(""); n != 1 {
		t.Fatalf("owner only: %d", n)
	}
	viewer, _ := d.CreateUser(ctx, "vic@example.com", "Vic", "hash")
	_ = d.AddMember(ctx, org.ID, viewer.ID, auth.RoleViewer)
	editor, _ := d.CreateUser(ctx, "ed@example.com", "Ed", "hash")
	_ = d.AddMember(ctx, org.ID, editor.ID, auth.RoleEditor)
	_ = d.AddMember(ctx, org2.ID, editor.ID, auth.RoleAdmin) // one person, one seat
	week := time.Now().Add(7 * 24 * time.Hour)
	_, _ = d.CreateInvitation(ctx, org.ID, "new@example.com", auth.RoleEditor, "h1", owner.ID, week)  // reserves a seat
	_, _ = d.CreateInvitation(ctx, org.ID, "ED@example.com", auth.RoleEditor, "h2", owner.ID, week)   // already counted
	_, _ = d.CreateInvitation(ctx, org.ID, "look@example.com", auth.RoleViewer, "h3", owner.ID, week) // free
	_, _ = d.CreateInvitation(ctx, org.ID, "old@example.com", auth.RoleEditor, "h4", owner.ID, time.Now().Add(-time.Hour))
	if n := count(""); n != 3 {
		t.Errorf("ada, ed, new: %d", n)
	}
	if n := count("Vic@example.com"); n != 4 {
		t.Errorf("promoting vic: %d", n)
	}
	if n := count("ed@example.com"); n != 3 {
		t.Errorf("ed already counted: %d", n)
	}
	_ = d.DisableUser(ctx, editor.ID)
	if n := count(""); n != 3 {
		// Ed's account is disabled, but the pending invitation to his address still reserves it.
		t.Errorf("after disabling ed: %d", n)
	}
}

func TestLicenseKeyStorage(t *testing.T) {
	d := newTestDB(t)
	ctx := context.Background()
	u, _, _ := d.SetupFirstOwner(ctx, "ada@example.com", "Ada", "hash", "Acme", "acme")
	if k, err := d.GetLicenseKey(ctx); err != nil || k != "" {
		t.Fatalf("none yet: %q %v", k, err)
	}
	_ = d.SetLicenseKey(ctx, "osl1.a.b", u.ID)
	_ = d.SetLicenseKey(ctx, "osl1.c.d", u.ID)
	if k, _ := d.GetLicenseKey(ctx); k != "osl1.c.d" {
		t.Errorf("key = %q", k)
	}
}
