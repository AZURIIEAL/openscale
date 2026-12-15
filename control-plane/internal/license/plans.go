package license

import (
	"encoding/json"
	"fmt"
	"slices"
	"sort"
	"strings"
	"time"
)

// Plan is a standard offer: what a license on it grants unless a deal
// says otherwise. Plans live in a JSON file the vendor edits, not in code.
type Plan struct {
	Label     string   `json:"label"`
	Seats     int      `json:"seats"` // 0: unlimited
	Features  []string `json:"features"`
	Months    int      `json:"months"`
	GraceDays int      `json:"graceDays"`
}

// Catalog is the vendor's plans by name.
type Catalog struct {
	Plans map[string]Plan `json:"plans"`
}

// ParseCatalog reads a plans file.
func ParseCatalog(raw []byte) (Catalog, error) {
	var c Catalog
	if err := json.Unmarshal(raw, &c); err != nil {
		return Catalog{}, fmt.Errorf("plans file: %w", err)
	}
	if len(c.Plans) == 0 {
		return Catalog{}, fmt.Errorf("plans file: no plans")
	}
	for name, p := range c.Plans {
		if p.Seats < 0 || p.Months <= 0 || p.GraceDays < 0 {
			return Catalog{}, fmt.Errorf("plans file: plan %q needs seats >= 0, months > 0 and graceDays >= 0", name)
		}
	}
	return c, nil
}

// Deal is one customer's terms on top of a plan: every field set here
// replaces or adjusts the plan's.
type Deal struct {
	Customer       string
	Seats          *int
	Months         *int
	ExpiresAt      time.Time // wins over Months
	GraceDays      *int
	AddFeatures    []string
	RemoveFeatures []string
	Note           string
}

// Issue resolves a plan and a deal into the terms to sign, starting now.
func (c Catalog) Issue(planName string, d Deal, now time.Time) (Terms, error) {
	p, ok := c.Plans[planName]
	if !ok {
		names := make([]string, 0, len(c.Plans))
		for n := range c.Plans {
			names = append(names, n)
		}
		sort.Strings(names)
		return Terms{}, fmt.Errorf("no plan %q; the plans are %s", planName, strings.Join(names, ", "))
	}
	t := Terms{
		Customer: strings.TrimSpace(d.Customer), Plan: planName, Seats: p.Seats,
		IssuedAt: now.UTC(), GraceDays: p.GraceDays, Note: d.Note,
	}
	if d.Seats != nil {
		t.Seats = *d.Seats
	}
	if d.GraceDays != nil {
		t.GraceDays = *d.GraceDays
	}
	months := p.Months
	if d.Months != nil {
		months = *d.Months
	}
	t.ExpiresAt = t.IssuedAt.AddDate(0, months, 0)
	if !d.ExpiresAt.IsZero() {
		t.ExpiresAt = d.ExpiresAt.UTC()
	}
	for _, f := range append(append([]string{}, p.Features...), d.AddFeatures...) {
		if !slices.Contains(t.Features, f) && !slices.Contains(d.RemoveFeatures, f) {
			t.Features = append(t.Features, f)
		}
	}
	return t, t.validate()
}
