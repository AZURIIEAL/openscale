package schedule

import (
	"errors"
	"testing"
	"time"
)

func at(s string) time.Time {
	t, err := time.Parse(time.RFC3339, s)
	if err != nil {
		panic(err)
	}
	return t
}

func TestNext(t *testing.T) {
	cases := []struct {
		expr, after, want string
	}{
		{"@daily", "2026-12-15T10:30:00Z", "2026-12-16T00:00:00Z"},
		{"@hourly", "2026-12-15T10:30:00Z", "2026-12-15T11:00:00Z"},
		{"0 2 * * *", "2026-12-15T01:59:00Z", "2026-12-15T02:00:00Z"},
		{"0 2 * * *", "2026-12-15T02:00:00Z", "2026-12-16T02:00:00Z"},
		{"30 6 * * 1", "2026-12-15T10:00:00Z", "2026-12-21T06:30:00Z"}, // Mondays
		{"*/15 * * * *", "2026-12-15T10:07:00Z", "2026-12-15T10:15:00Z"},
	}
	for _, c := range cases {
		s, err := Parse(c.expr)
		if err != nil {
			t.Fatalf("%s: %v", c.expr, err)
		}
		if got := s.Next(at(c.after)); !got.Equal(at(c.want)) {
			t.Errorf("%s after %s = %s, want %s", c.expr, c.after, got.Format(time.RFC3339), c.want)
		}
	}
}

func TestNextIsUTC(t *testing.T) {
	s, _ := Parse("0 2 * * *")
	ist := time.FixedZone("IST", 5*3600+1800)
	got := s.Next(time.Date(2026, 12, 15, 1, 0, 0, 0, ist)) // 2026-12-14 19:30 UTC
	if !got.Equal(at("2026-12-15T02:00:00Z")) || got.Location() != time.UTC {
		t.Errorf("got %s", got)
	}
}

func TestParseRefuses(t *testing.T) {
	for _, expr := range []string{
		"", "nonsense", "61 * * * *", "* * * *", // malformed
		"* * * * *", "*/2 * * * *", // more often than every 5 minutes
		"0 0 30 2 *", // never fires (February 30th)
	} {
		if _, err := Parse(expr); !errors.Is(err, ErrInvalid) {
			t.Errorf("Parse(%q) = %v, want ErrInvalid", expr, err)
		}
	}
}

func TestParseTrims(t *testing.T) {
	s, err := Parse("  @weekly ")
	if err != nil || s.Expr() != "@weekly" {
		t.Fatalf("%v %v", s, err)
	}
}

func TestDescribe(t *testing.T) {
	cases := map[string]string{
		"@hourly":      "every hour",
		"@daily":       "every day at 00:00 UTC",
		"0 2 * * *":    "every day at 02:00 UTC",
		"30 6 * * 1":   "every Monday at 06:30 UTC",
		"@weekly":      "every Sunday at 00:00 UTC",
		"*/15 * * * *": "cron */15 * * * * (UTC)",
	}
	for expr, want := range cases {
		s, err := Parse(expr)
		if err != nil {
			t.Fatal(err)
		}
		if got := s.Describe(); got != want {
			t.Errorf("Describe(%q) = %q, want %q", expr, got, want)
		}
	}
}
