package license

import (
	"errors"
	"strings"
	"testing"
	"time"
)

const catalogJSON = `{
  "plans": {
    "team":     {"label": "Team",     "seats": 10, "features": ["assistant"], "months": 12, "graceDays": 30},
    "business": {"label": "Business", "seats": 50, "features": ["assistant", "priority-support"], "months": 12, "graceDays": 30}
  }
}`

func TestIssueFromAPlan(t *testing.T) {
	c, err := ParseCatalog([]byte(catalogJSON))
	if err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 12, 15, 9, 0, 0, 0, time.UTC)
	terms, err := c.Issue("team", Deal{Customer: "Acme"}, now)
	if err != nil {
		t.Fatal(err)
	}
	if terms.Plan != "team" || terms.Seats != 10 || !terms.Has("assistant") || terms.GraceDays != 30 ||
		!terms.ExpiresAt.Equal(time.Date(2027, 12, 15, 9, 0, 0, 0, time.UTC)) {
		t.Errorf("terms = %+v", terms)
	}
}

func TestADealOverridesItsPlan(t *testing.T) {
	c, _ := ParseCatalog([]byte(catalogJSON))
	now := time.Date(2026, 12, 15, 0, 0, 0, 0, time.UTC)
	seats, months, grace := 25, 3, 0
	terms, err := c.Issue("business", Deal{
		Customer: "Beta Corp", Seats: &seats, Months: &months, GraceDays: &grace,
		AddFeatures: []string{"sso-saml"}, RemoveFeatures: []string{"priority-support"},
		Note: "pilot: 3 months, 25 seats",
	}, now)
	if err != nil {
		t.Fatal(err)
	}
	if terms.Seats != 25 || terms.GraceDays != 0 || !terms.Has("sso-saml") || terms.Has("priority-support") || !terms.Has("assistant") ||
		!terms.ExpiresAt.Equal(now.AddDate(0, 3, 0)) || terms.Note != "pilot: 3 months, 25 seats" {
		t.Errorf("terms = %+v", terms)
	}
	// A fixed end date wins over months.
	end := time.Date(2027, 6, 30, 0, 0, 0, 0, time.UTC)
	terms, _ = c.Issue("team", Deal{Customer: "Gamma", ExpiresAt: end}, now)
	if !terms.ExpiresAt.Equal(end) {
		t.Errorf("expires = %s", terms.ExpiresAt)
	}
}

func TestIssueRefusals(t *testing.T) {
	c, _ := ParseCatalog([]byte(catalogJSON))
	now := time.Now()
	if _, err := c.Issue("enterprise", Deal{Customer: "A"}, now); err == nil || !strings.Contains(err.Error(), "team") {
		t.Errorf("unknown plan should list the known ones: %v", err)
	}
	if _, err := c.Issue("team", Deal{}, now); !errors.Is(err, ErrInvalid) {
		t.Errorf("no customer: %v", err)
	}
	for _, bad := range []string{`{}`, `{"plans": {"x": {"seats": -1, "months": 12}}}`, `{"plans": {"x": {"seats": 1, "months": 0}}}`, `nope`} {
		if _, err := ParseCatalog([]byte(bad)); err == nil {
			t.Errorf("ParseCatalog(%s) should fail", bad)
		}
	}
}
