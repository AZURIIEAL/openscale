// Package license reads and signs OpenScale license keys. A key is the
// terms a customer bought (plan, paid seats, features, dates), signed with
// the vendor's Ed25519 key, so an install can check it offline: nothing
// about an install's data or use ever leaves it for licensing.
//
// Seats are people with a paid role (editor and up) across the install;
// viewers are free. A key past its end keeps everyone working: during the
// grace days it still counts, then new seats fall back to the free tier.
package license

import (
	"crypto/ed25519"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"slices"
	"strings"
	"time"
)

// ErrInvalid is a key that doesn't parse, isn't signed by the vendor, or
// terms that make no sense.
var ErrInvalid = errors.New("invalid license")

const prefix = "osl1"

// Terms is what a key grants.
type Terms struct {
	Customer string `json:"customer"`
	Plan     string `json:"plan"`
	// Seats is how many people may hold a paid role (editor and up); 0 is
	// unlimited.
	Seats     int       `json:"seats"`
	Features  []string  `json:"features,omitempty"`
	IssuedAt  time.Time `json:"issuedAt"`
	ExpiresAt time.Time `json:"expiresAt"`
	// GraceDays after ExpiresAt during which the key still counts.
	GraceDays int `json:"graceDays,omitempty"`
	// Note is the vendor's own: why this deal differs from its plan.
	Note string `json:"note,omitempty"`
}

// Community is the free tier: an install without a key, or past its grace.
var Community = Terms{Customer: "", Plan: "community", Seats: 3}

// Has reports whether the terms include a feature.
func (t Terms) Has(feature string) bool { return slices.Contains(t.Features, feature) }

func (t Terms) validate() error {
	switch {
	case strings.TrimSpace(t.Customer) == "":
		return fmt.Errorf("%w: customer is required", ErrInvalid)
	case strings.TrimSpace(t.Plan) == "":
		return fmt.Errorf("%w: plan is required", ErrInvalid)
	case t.Seats < 0:
		return fmt.Errorf("%w: seats can't be negative", ErrInvalid)
	case t.GraceDays < 0:
		return fmt.Errorf("%w: grace days can't be negative", ErrInvalid)
	case t.IssuedAt.IsZero() || t.ExpiresAt.Before(t.IssuedAt):
		return fmt.Errorf("%w: it must end after it starts", ErrInvalid)
	}
	return nil
}

// Sign makes a key for terms with the vendor's private key.
func Sign(t Terms, priv ed25519.PrivateKey) (string, error) {
	if err := t.validate(); err != nil {
		return "", err
	}
	payload, err := json.Marshal(t)
	if err != nil {
		return "", err
	}
	body := prefix + "." + base64.RawURLEncoding.EncodeToString(payload)
	sig := ed25519.Sign(priv, []byte(body))
	return body + "." + base64.RawURLEncoding.EncodeToString(sig), nil
}

// Verify checks a key against the vendor's public key and returns its terms.
func Verify(key string, pub ed25519.PublicKey) (Terms, error) {
	parts := strings.Split(key, ".")
	if len(parts) != 3 || parts[0] != prefix || len(pub) != ed25519.PublicKeySize {
		return Terms{}, fmt.Errorf("%w: not a license key", ErrInvalid)
	}
	sig, err := base64.RawURLEncoding.DecodeString(parts[2])
	if err != nil || !ed25519.Verify(pub, []byte(parts[0]+"."+parts[1]), sig) {
		return Terms{}, fmt.Errorf("%w: not signed by OpenScale", ErrInvalid)
	}
	payload, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return Terms{}, fmt.Errorf("%w: unreadable terms", ErrInvalid)
	}
	var t Terms
	if err := json.Unmarshal(payload, &t); err != nil {
		return Terms{}, fmt.Errorf("%w: unreadable terms", ErrInvalid)
	}
	if err := t.validate(); err != nil {
		return Terms{}, err
	}
	return t, nil
}

// Status is where a license stands.
type Status string

const (
	StatusCommunity Status = "community" // no key
	StatusActive    Status = "active"
	StatusGrace     Status = "grace"   // past its end, within grace days
	StatusExpired   Status = "expired" // past grace: free-tier seats for newcomers
)

// State is a license applied to an install at a moment.
type State struct {
	Status    Status    `json:"status"`
	Customer  string    `json:"customer,omitempty"`
	Plan      string    `json:"plan"`
	Features  []string  `json:"features"`
	SeatsUsed int       `json:"seatsUsed"`
	SeatLimit int       `json:"seatLimit"` // 0: unlimited
	ExpiresAt time.Time `json:"expiresAt,omitzero"`
	// DaysLeft until the end (active) or until grace runs out (grace).
	DaysLeft int    `json:"daysLeft,omitempty"`
	Note     string `json:"note,omitempty"`
}

// CanAddSeat reports whether one more person may take a paid role.
func (s State) CanAddSeat() bool { return s.SeatLimit == 0 || s.SeatsUsed < s.SeatLimit }

// Evaluate applies terms (nil: no key) at now, with seatsUsed paid seats taken.
func Evaluate(t *Terms, now time.Time, seatsUsed int) State {
	if t == nil {
		return State{Status: StatusCommunity, Plan: Community.Plan, Features: []string{}, SeatsUsed: seatsUsed, SeatLimit: Community.Seats}
	}
	s := State{
		Customer: t.Customer, Plan: t.Plan, Features: append([]string{}, t.Features...),
		SeatsUsed: seatsUsed, SeatLimit: t.Seats, ExpiresAt: t.ExpiresAt, Note: t.Note,
	}
	graceEnd := t.ExpiresAt.Add(time.Duration(t.GraceDays) * 24 * time.Hour)
	switch {
	case !now.After(t.ExpiresAt):
		s.Status, s.DaysLeft = StatusActive, daysUntil(now, t.ExpiresAt)
	case !now.After(graceEnd):
		s.Status, s.DaysLeft = StatusGrace, daysUntil(now, graceEnd)
	default:
		s.Status, s.SeatLimit, s.Features = StatusExpired, Community.Seats, []string{}
	}
	return s
}

func daysUntil(now, end time.Time) int {
	return int(math.Ceil(end.Sub(now).Hours() / 24))
}
