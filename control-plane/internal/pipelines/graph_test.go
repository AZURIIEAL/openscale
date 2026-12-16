package pipelines

import (
	"errors"
	"reflect"
	"testing"

	"github.com/AZURIIEAL/openscale/control-plane/internal/jobs"
)

func TestParseStepsTurnsALegacyListIntoAChain(t *testing.T) {
	steps, err := ParseSteps([]byte(`[{"jobType":"a"},{"jobType":"b"},{"jobType":"c"}]`))
	if err != nil {
		t.Fatal(err)
	}
	ids := []string{steps[0].ID, steps[1].ID, steps[2].ID}
	if !reflect.DeepEqual(ids, []string{"step1", "step2", "step3"}) {
		t.Fatalf("ids = %v", ids)
	}
	if len(steps[0].DependsOn) != 0 || steps[0].DependsOn == nil {
		t.Errorf("first step should depend on nothing, explicitly: %#v", steps[0].DependsOn)
	}
	if !reflect.DeepEqual(steps[1].DependsOn, []string{"step1"}) || !reflect.DeepEqual(steps[2].DependsOn, []string{"step2"}) {
		t.Errorf("not a chain: %v %v", steps[1].DependsOn, steps[2].DependsOn)
	}
}

func TestParseStepsKeepsAGraph(t *testing.T) {
	steps, err := ParseSteps([]byte(`[
		{"id":"load","jobType":"a","dependsOn":[]},
		{"id":"left","jobType":"b","dependsOn":["load"]},
		{"id":"right","jobType":"b","dependsOn":["load"]},
		{"id":"join","jobType":"c","dependsOn":["left","right"]},
		{"jobType":"d"}]`))
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(steps[3].DependsOn, []string{"left", "right"}) {
		t.Errorf("join deps = %v", steps[3].DependsOn)
	}
	// In a graph, a step that names no dependencies is a root, not chained.
	if steps[4].ID != "step5" || steps[4].DependsOn == nil || len(steps[4].DependsOn) != 0 {
		t.Errorf("unnamed step = %+v", steps[4])
	}
}

func TestParseStepsRefusesBrokenGraphs(t *testing.T) {
	for name, raw := range map[string]string{
		"duplicate id": `[{"id":"a","jobType":"x","dependsOn":[]},{"id":"a","jobType":"x","dependsOn":[]}]`,
		"unknown dep":  `[{"id":"a","jobType":"x","dependsOn":["nope"]}]`,
		"self dep":     `[{"id":"a","jobType":"x","dependsOn":["a"]}]`,
		"cycle":        `[{"id":"a","jobType":"x","dependsOn":["c"]},{"id":"b","jobType":"x","dependsOn":["a"]},{"id":"c","jobType":"x","dependsOn":["b"]}]`,
		"bad id":       `[{"id":"has space","jobType":"x","dependsOn":[]}]`,
		"repeated dep": `[{"id":"a","jobType":"x","dependsOn":[]},{"id":"b","jobType":"x","dependsOn":["a","a"]}]`,
	} {
		if _, err := ParseSteps([]byte(raw)); !errors.Is(err, ErrInvalid) {
			t.Errorf("%s: want ErrInvalid, got %v", name, err)
		}
	}
}

// graph: 0 -> {1, 2} -> 3
func diamond() []Step {
	return []Step{
		{ID: "a", DependsOn: []string{}},
		{ID: "b", DependsOn: []string{"a"}},
		{ID: "c", DependsOn: []string{"a"}},
		{ID: "d", DependsOn: []string{"b", "c"}},
	}
}

func TestPlanRun(t *testing.T) {
	ok, partial, running, failed, cancelled := jobs.StatusSucceeded, jobs.StatusPartial, jobs.StatusRunning, jobs.StatusFailed, jobs.StatusCancelled
	cases := []struct {
		name string
		jobs map[int]jobs.Status
		want Plan
	}{
		{"nothing yet: roots start", nil, Plan{Dispatch: []int{0}, Status: running, FailedStep: -1}},
		{"root running: wait", map[int]jobs.Status{0: running}, Plan{Status: running, FailedStep: -1}},
		{"root done: both branches start", map[int]jobs.Status{0: ok}, Plan{Dispatch: []int{1, 2}, Status: running, FailedStep: -1, Completed: 1}},
		{"one branch done: join waits", map[int]jobs.Status{0: ok, 1: ok, 2: running}, Plan{Status: running, FailedStep: -1, Completed: 2}},
		{"partial counts as done", map[int]jobs.Status{0: ok, 1: partial, 2: ok}, Plan{Dispatch: []int{3}, Status: running, FailedStep: -1, Completed: 3}},
		{"all done", map[int]jobs.Status{0: ok, 1: ok, 2: ok, 3: ok}, Plan{Done: true, Status: ok, FailedStep: -1, Completed: 4}},
		{"failure waits for in-flight steps", map[int]jobs.Status{0: ok, 1: failed, 2: running}, Plan{Status: running, FailedStep: 1, Completed: 1}},
		{"failure finishes once quiet", map[int]jobs.Status{0: ok, 1: failed, 2: ok}, Plan{Done: true, Status: failed, FailedStep: 1, Completed: 2}},
		{"cancel", map[int]jobs.Status{0: cancelled}, Plan{Done: true, Status: cancelled, FailedStep: 0}},
	}
	for _, c := range cases {
		got := PlanRun(diamond(), c.jobs)
		if !reflect.DeepEqual(got, c.want) {
			t.Errorf("%s:\n got %+v\nwant %+v", c.name, got, c.want)
		}
	}
}

func TestPlanRunStartsEveryRoot(t *testing.T) {
	steps := []Step{{ID: "a", DependsOn: []string{}}, {ID: "b", DependsOn: []string{}}}
	if got := PlanRun(steps, nil).Dispatch; !reflect.DeepEqual(got, []int{0, 1}) {
		t.Errorf("dispatch = %v", got)
	}
}

func TestNormalizeLegacyRunSnapshot(t *testing.T) {
	// Runs started before graphs stored steps without ids.
	steps := Normalize([]Step{{JobType: "a"}, {JobType: "b"}})
	if got := PlanRun(steps, map[int]jobs.Status{0: jobs.StatusSucceeded}).Dispatch; !reflect.DeepEqual(got, []int{1}) {
		t.Errorf("dispatch = %v", got)
	}
}
