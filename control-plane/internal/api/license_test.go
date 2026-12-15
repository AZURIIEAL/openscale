package api

import (
	"crypto/ed25519"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/AZURIIEAL/openscale/control-plane/internal/db/dbtest"
	"github.com/AZURIIEAL/openscale/control-plane/internal/license"
	"github.com/AZURIIEAL/openscale/control-plane/internal/metrics"
)

func licenseServer(t *testing.T, pub ed25519.PublicKey, envKey string) *httptest.Server {
	t.Helper()
	d := dbtest.New(t)
	srv := httptest.NewServer(NewRouter(Deps{
		DB:             d,
		Metrics:        metrics.New(d),
		FrontendOrigin: "http://localhost:5173",
		Auth: AuthConfig{SessionTTL: time.Hour, AllowSignup: true, AllowOrgCreation: true,
			License: LicenseConfig{PublicKey: pub, Key: envKey}},
	}))
	t.Cleanup(srv.Close)
	return srv
}

func signedKey(t *testing.T, priv ed25519.PrivateKey, seats int, issued, expires time.Time) string {
	t.Helper()
	key, err := license.Sign(license.Terms{Customer: "Acme", Plan: "team", Seats: seats, IssuedAt: issued, ExpiresAt: expires, GraceDays: 7}, priv)
	if err != nil {
		t.Fatal(err)
	}
	return key
}

type licenseBody struct {
	Status    string `json:"status"`
	Plan      string `json:"plan"`
	Customer  string `json:"customer"`
	SeatsUsed int    `json:"seatsUsed"`
	SeatLimit int    `json:"seatLimit"`
}

func inviteAs(c *client, orgID, email, role string) (int, string) {
	return c.do("POST", "/api/orgs/"+orgID+"/invitations", map[string]string{"email": email, "role": role})
}

func TestFreeTierSeatsAreEnforced(t *testing.T) {
	pub, _, _ := ed25519.GenerateKey(nil)
	srv := licenseServer(t, pub, "")
	owner, orgID := setupOwner(t, srv)

	st := decode[licenseBody](t, owner.mustDo(http.StatusOK, "GET", "/api/license", nil))
	if st.Status != "community" || st.SeatLimit != 3 || st.SeatsUsed != 1 {
		t.Fatalf("license = %+v", st)
	}
	// Two more paid seats fit (one reserved by a pending invitation); viewers are free.
	editor := invite(t, srv, owner, orgID, "ed@example.com", "editor")
	if code, out := inviteAs(owner, orgID, "al@example.com", "admin"); code != http.StatusCreated {
		t.Fatalf("third seat: %d %s", code, out)
	}
	viewer := invite(t, srv, owner, orgID, "vic@example.com", "viewer")
	_ = viewer
	code, out := inviteAs(owner, orgID, "fourth@example.com", "editor")
	if code != http.StatusPaymentRequired || !strings.Contains(out, "seats") {
		t.Errorf("fourth paid seat: %d %s", code, out)
	}
	// Promoting the viewer would take a fourth seat; moving the editor within paid roles doesn't.
	members := decode[[]struct {
		UserID string `json:"userId"`
		Email  string `json:"email"`
	}](t, owner.mustDo(http.StatusOK, "GET", "/api/orgs/"+orgID+"/members", nil))
	ids := map[string]string{}
	for _, m := range members {
		ids[m.Email] = m.UserID
	}
	if code, _ := owner.do("PATCH", "/api/orgs/"+orgID+"/members/"+ids["vic@example.com"], map[string]string{"role": "editor"}); code != http.StatusPaymentRequired {
		t.Errorf("promote viewer: %d", code)
	}
	owner.mustDo(http.StatusNoContent, "PATCH", "/api/orgs/"+orgID+"/members/"+ids["ed@example.com"], map[string]string{"role": "admin"})
	// A newcomer signing up would own an organization: a paid seat.
	if code, _ := newClient(t, srv).do("POST", "/api/auth/signup", signupBody("cy@example.com")); code != http.StatusPaymentRequired {
		t.Errorf("signup when full: %d", code)
	}
	// So would a viewer creating their own organization.
	if code, _ := viewer.do("POST", "/api/orgs", map[string]string{"name": "Vic's"}); code != http.StatusPaymentRequired {
		t.Errorf("org creation when full: %d", code)
	}
	// Seats used shows all three.
	if st := decode[licenseBody](t, editor.mustDo(http.StatusOK, "GET", "/api/license", nil)); st.SeatsUsed != 3 {
		t.Errorf("seats used = %d", st.SeatsUsed)
	}
}

func TestInstallingALicense(t *testing.T) {
	pub, priv, _ := ed25519.GenerateKey(nil)
	srv := licenseServer(t, pub, "")
	owner, orgID := setupOwner(t, srv)
	member := invite(t, srv, owner, orgID, "ed@example.com", "editor")
	now := time.Now()

	member.mustDo(http.StatusForbidden, "PUT", "/api/license", map[string]string{"key": signedKey(t, priv, 10, now, now.Add(time.Hour))})
	_, otherPriv, _ := ed25519.GenerateKey(nil)
	if code, out := owner.do("PUT", "/api/license", map[string]string{"key": signedKey(t, otherPriv, 10, now, now.Add(time.Hour))}); code != http.StatusBadRequest || !strings.Contains(out, "signed") {
		t.Errorf("foreign key: %d %s", code, out)
	}
	st := decode[licenseBody](t, owner.mustDo(http.StatusOK, "PUT", "/api/license", map[string]string{"key": signedKey(t, priv, 10, now, now.Add(30*24*time.Hour))}))
	if st.Status != "active" || st.SeatLimit != 10 || st.Customer != "Acme" || st.SeatsUsed != 2 {
		t.Fatalf("installed = %+v", st)
	}
	for _, e := range []string{"a@example.com", "b@example.com", "c@example.com"} {
		if code, out := inviteAs(owner, orgID, e, "editor"); code != http.StatusCreated {
			t.Fatalf("seat for %s: %d %s", e, code, out)
		}
	}

	// A key long past its grace: everyone keeps working; new paid seats only up to the free tier.
	old := signedKey(t, priv, 10, now.Add(-400*24*time.Hour), now.Add(-30*24*time.Hour))
	st = decode[licenseBody](t, owner.mustDo(http.StatusOK, "PUT", "/api/license", map[string]string{"key": old}))
	if st.Status != "expired" || st.SeatLimit != 3 {
		t.Errorf("expired = %+v", st)
	}
	if code, _ := inviteAs(owner, orgID, "d@example.com", "editor"); code != http.StatusPaymentRequired {
		t.Errorf("new seat on an expired key: %d", code)
	}
	member.mustDo(http.StatusOK, "GET", "/api/auth/status", nil)
}

func TestLicenseFromTheEnvironment(t *testing.T) {
	pub, priv, _ := ed25519.GenerateKey(nil)
	now := time.Now()
	srv := licenseServer(t, pub, signedKey(t, priv, 50, now, now.Add(24*time.Hour)))
	owner, _ := setupOwner(t, srv)
	if st := decode[licenseBody](t, owner.mustDo(http.StatusOK, "GET", "/api/license", nil)); st.SeatLimit != 50 || st.Status != "active" {
		t.Errorf("env license = %+v", st)
	}
}
