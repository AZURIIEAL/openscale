// Package schedule turns a pipeline's cron expression into run times. It
// accepts the standard five fields (minute hour day-of-month month
// day-of-week) and the @hourly/@daily/@weekly/@monthly shorthands, always
// in UTC, and refuses schedules that would run more often than every five
// minutes. Pure: no clock, no I/O.
package schedule

import (
	"errors"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/robfig/cron/v3"
)

// ErrInvalid wraps every reason a schedule is refused.
var ErrInvalid = errors.New("invalid schedule")

// MinInterval is the shortest gap allowed between two runs.
const MinInterval = 5 * time.Minute

var parser = cron.NewParser(cron.Minute | cron.Hour | cron.Dom | cron.Month | cron.Dow | cron.Descriptor)

// Schedule is a parsed cron expression.
type Schedule struct {
	expr  string
	sched cron.Schedule
}

// Parse checks expr and returns its schedule.
func Parse(expr string) (Schedule, error) {
	expr = strings.TrimSpace(expr)
	if expr == "" {
		return Schedule{}, fmt.Errorf("%w: empty", ErrInvalid)
	}
	if strings.HasPrefix(expr, "@every") || strings.HasPrefix(expr, "TZ=") || strings.HasPrefix(expr, "CRON_TZ=") {
		return Schedule{}, fmt.Errorf("%w: use five cron fields or @hourly/@daily/@weekly/@monthly (times are UTC)", ErrInvalid)
	}
	sched, err := parser.Parse(expr)
	if err != nil {
		return Schedule{}, fmt.Errorf("%w: %v", ErrInvalid, err)
	}
	s := Schedule{expr: expr, sched: sched}
	// Look at a year of runs from a fixed point: none means it never fires,
	// and any two closer than MinInterval means it fires too often.
	from := time.Date(2025, 1, 1, 0, 0, 0, 0, time.UTC)
	first := s.Next(from)
	if first.IsZero() || first.Sub(from) > 366*24*time.Hour {
		return Schedule{}, fmt.Errorf("%w: %q never runs", ErrInvalid, expr)
	}
	prev := first
	for i := 0; i < 50; i++ {
		next := s.Next(prev)
		if next.IsZero() {
			break
		}
		if next.Sub(prev) < MinInterval {
			return Schedule{}, fmt.Errorf("%w: runs more often than every %s", ErrInvalid, MinInterval)
		}
		prev = next
	}
	return s, nil
}

// Expr is the expression as given, trimmed.
func (s Schedule) Expr() string { return s.expr }

// Next is the first run time strictly after t, in UTC.
func (s Schedule) Next(t time.Time) time.Time {
	return s.sched.Next(t.UTC()).UTC()
}

var weekdays = []string{"Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"}

// Describe says when the schedule runs, in words where that's simple.
func (s Schedule) Describe() string {
	switch s.expr {
	case "@hourly":
		return "every hour"
	case "@daily", "@midnight":
		return "every day at 00:00 UTC"
	case "@weekly":
		return "every Sunday at 00:00 UTC"
	case "@monthly":
		return "on the 1st of every month at 00:00 UTC"
	}
	f := strings.Fields(s.expr)
	if len(f) == 5 && f[2] == "*" && f[3] == "*" {
		minute, errM := strconv.Atoi(f[0])
		hour, errH := strconv.Atoi(f[1])
		if errM == nil && errH == nil {
			clock := fmt.Sprintf("%02d:%02d UTC", hour, minute)
			if f[4] == "*" {
				return "every day at " + clock
			}
			if d, err := strconv.Atoi(f[4]); err == nil && d >= 0 && d <= 7 {
				return fmt.Sprintf("every %s at %s", weekdays[d%7], clock)
			}
		}
	}
	return "cron " + s.expr + " (UTC)"
}
