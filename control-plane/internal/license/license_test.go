package license

import (
	"crypto/ed25519"
	"errors"
	"strings"
	"testing"
	"time"
)

var day = 24 * time.Hour

func keys(t *testing.T) (ed25519.PublicKey, ed25519.PrivateKey) {
	t.Helper()
	pub, priv, err := ed25519.GenerateKey(nil)
	if err != nil {
		t.Fatal(err)
	}
	return pub, priv
}

func TestSignAndVerify(t *testing.T) {
	pub, priv := keys(t)
	now := time.Date(2026, 12, 15, 0, 0, 0, 0, time.UTC)
	terms := Terms{Customer: "Acme", Plan: "team", Seats: 25, Features: []string{"assistant"}, IssuedAt: now, ExpiresAt: now.Add(365 * day), GraceDays: 30, Note: "launch discount"}
	key, err := Sign(terms, priv)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(key, "osl1.") {
		t.Errorf("key = %s", key)
	}
	got, err := Verify(key, pub)
	if err != nil {
		t.Fatal(err)
	}
	if got.Customer != "Acme" || got.Seats != 25 || !got.Has("assistant") || got.Has("other") || got.Note != "launch discount" {
		t.Errorf("terms = %+v", got)
	}

	// Any change to the terms breaks the signature.
	parts := strings.Split(key, ".")
	tampered, _ := Sign(Terms{Customer: "Acme", Plan: "team", Seats: 2500, IssuedAt: now, ExpiresAt: now.Add(365 * day)}, priv)
	forged := parts[0] + "." + strings.Split(tampered, ".")[1] + "." + parts[2]
	if _, err := Verify(forged, pub); !errors.Is(err, ErrInvalid) {
		t.Errorf("forged: %v", err)
	}
	// Signed by someone else.
	_, otherPriv := keys(t)
	other, _ := Sign(terms, otherPriv)
	if _, err := Verify(other, pub); !errors.Is(err, ErrInvalid) {
		t.Errorf("other signer: %v", err)
	}
	for _, bad := range []string{"", "osl1.", "osl1.a.b", "nope.x.y", key + ".extra", " " + key} {
		if _, err := Verify(bad, pub); !errors.Is(err, ErrInvalid) {
			t.Errorf("Verify(%q) = %v", bad, err)
		}
	}
}

func TestSignRefusesNonsense(t *testing.T) {
	_, priv := keys(t)
	now := time.Now()
	for _, terms := range []Terms{
		{Plan: "team", Seats: 5, IssuedAt: now, ExpiresAt: now.Add(day)},                      // no customer
		{Customer: "A", Seats: 5, IssuedAt: now, ExpiresAt: now.Add(day)},                     // no plan
		{Customer: "A", Plan: "team", Seats: -1, IssuedAt: now, ExpiresAt: now.Add(day)},      // negative seats
		{Customer: "A", Plan: "team", Seats: 5, IssuedAt: now, ExpiresAt: now.Add(-day)},      // ends before it starts
		{Customer: "A", Plan: "team", Seats: 5, IssuedAt: now, ExpiresAt: now, GraceDays: -2}, // negative grace
	} {
		if _, err := Sign(terms, priv); !errors.Is(err, ErrInvalid) {
			t.Errorf("Sign(%+v) = %v", terms, err)
		}
	}
}

func TestStateOverTime(t *testing.T) {
	start := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	terms := Terms{Customer: "Acme", Plan: "team", Seats: 10, IssuedAt: start, ExpiresAt: start.Add(100 * day), GraceDays: 14}

	s := Evaluate(&terms, start.Add(10*day), 4)
	if s.Status != StatusActive || s.SeatLimit != 10 || s.SeatsUsed != 4 || s.DaysLeft != 90 || !s.CanAddSeat() {
		t.Errorf("active: %+v", s)
	}
	if s := Evaluate(&terms, start.Add(10*day), 10); s.CanAddSeat() {
		t.Error("full seats must refuse another")
	}
	// Expired, within grace: still the licensed seats, with a warning.
	s = Evaluate(&terms, start.Add(105*day), 4)
	if s.Status != StatusGrace || s.SeatLimit != 10 || s.DaysLeft != 9 {
		t.Errorf("grace: %+v", s)
	}
	// Past grace: existing people keep working; new seats only up to the free tier.
	s = Evaluate(&terms, start.Add(200*day), 4)
	if s.Status != StatusExpired || s.SeatLimit != Community.Seats || s.CanAddSeat() {
		t.Errorf("expired: %+v", s)
	}
	// No key at all: the free tier.
	s = Evaluate(nil, start, 2)
	if s.Status != StatusCommunity || s.Plan != "community" || s.SeatLimit != Community.Seats || !s.CanAddSeat() {
		t.Errorf("community: %+v", s)
	}
	// Unlimited seats.
	unlimited := terms
	unlimited.Seats = 0
	if s := Evaluate(&unlimited, start, 5000); s.SeatLimit != 0 || !s.CanAddSeat() {
		t.Errorf("unlimited: %+v", s)
	}
}

func TestTheBuiltInVendorKeyDecodes(t *testing.T) {
	if _, err := VendorKey(); err != nil {
		t.Fatal(err)
	}
}
