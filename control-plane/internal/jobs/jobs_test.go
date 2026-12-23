package jobs

import "testing"

func TestIsTerminal(t *testing.T) {
	terminal := []Status{StatusSucceeded, StatusPartial, StatusFailed, StatusCancelled}
	active := []Status{StatusQueued, StatusRunning}
	for _, s := range terminal {
		if !IsTerminal(s) {
			t.Errorf("%q should be terminal", s)
		}
	}
	for _, s := range active {
		if IsTerminal(s) {
			t.Errorf("%q should not be terminal", s)
		}
	}
}
