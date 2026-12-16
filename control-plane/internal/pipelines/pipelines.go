// Package pipelines is the pipeline domain: a pipeline is a graph of job
// steps; each step starts once the steps it depends on have succeeded, so
// independent steps run side by side. The control-plane's orchestrator
// runs them.
// Pure types and rules only; internal/db stores them and internal/api runs
// them.
package pipelines

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"

	"github.com/AZURIIEAL/openscale/control-plane/internal/jobs"
)

// ErrInvalid wraps every reason a pipeline definition is refused (400).
var ErrInvalid = errors.New("invalid pipeline")

// MaxSteps caps a pipeline's length; a chain longer than this is a mistake.
const MaxSteps = 20

// Mirrors the CHECK constraint in migration 0009.
var namePattern = regexp.MustCompile(`^[a-z][a-z0-9_]{0,62}$`)

// Step is one job of a pipeline, queued with Params once every step named
// in DependsOn has succeeded. ID names the step within its pipeline.
type Step struct {
	ID        string         `json:"id"`
	JobType   string         `json:"jobType"`
	Params    map[string]any `json:"params"`
	DependsOn []string       `json:"dependsOn"`
}

// Pipeline is a saved, re-runnable graph of steps.
type Pipeline struct {
	ID          string `json:"id"`
	ProjectID   string `json:"projectId"`
	Name        string `json:"name"`
	Description string `json:"description"`
	Steps       []Step `json:"steps"`
	// Parameters are the values a run can set; see params.go.
	Parameters []Parameter `json:"parameters"`
	// Schedule is a cron expression (internal/schedule, UTC); "" means the
	// pipeline only runs when someone starts it.
	Schedule string `json:"schedule,omitempty"`
	// NextRunAt is when the scheduler starts it next.
	NextRunAt *time.Time `json:"nextRunAt,omitempty"`
	// SavedBy is the user who last saved it: its code steps run as them.
	SavedBy   string    `json:"savedBy,omitempty"`
	CreatedAt time.Time `json:"createdAt"`
	UpdatedAt time.Time `json:"updatedAt"`
}

// StepJob is the job run queued for one step of a pipeline run.
type StepJob struct {
	StepIndex int         `json:"stepIndex"`
	RunID     string      `json:"runId"`
	Status    jobs.Status `json:"status"`
}

// Run is one execution of a pipeline. Status is running until every step
// succeeds (succeeded), a step fails or is cancelled (failed / cancelled),
// or a person cancels the run (cancelled). CurrentStep counts the steps
// done so far, for progress.
type Run struct {
	ID           string  `json:"id"`
	ProjectID    string  `json:"projectId"`
	PipelineID   *string `json:"pipelineId,omitempty"`
	PipelineName string  `json:"pipelineName"`
	Steps        []Step  `json:"steps"`
	// Params are the parameter values this run used (already substituted
	// into Steps); jobs get them as run variables.
	Params      map[string]string `json:"params"`
	Status      jobs.Status       `json:"status"`
	CurrentStep int               `json:"currentStep"`
	Error       *string           `json:"error,omitempty"`
	SubmittedAt time.Time         `json:"submittedAt"`
	FinishedAt  *time.Time        `json:"finishedAt,omitempty"`
	Jobs        []StepJob         `json:"jobs"`
}

// ValidateName checks a pipeline name.
func ValidateName(name string) error {
	if !namePattern.MatchString(name) {
		return fmt.Errorf("%w: name must start with a letter and contain only lowercase letters, digits and underscores (max 63 chars)", ErrInvalid)
	}
	return nil
}

// ParseSteps decodes a steps list strictly (unknown fields refused) and
// checks its shape. Whether each job type exists and accepts its params is
// the catalog's call: see CheckSteps.
func ParseSteps(raw json.RawMessage) ([]Step, error) {
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	var steps []Step
	if err := dec.Decode(&steps); err != nil {
		return nil, fmt.Errorf("%w: steps must be a list of {id, jobType, params, dependsOn}: %v", ErrInvalid, err)
	}
	if len(steps) == 0 || len(steps) > MaxSteps {
		return nil, fmt.Errorf("%w: a pipeline needs 1 to %d steps", ErrInvalid, MaxSteps)
	}
	for i := range steps {
		steps[i].JobType = strings.TrimSpace(steps[i].JobType)
		if steps[i].JobType == "" {
			return nil, fmt.Errorf("%w: step %d: jobType is required", ErrInvalid, i+1)
		}
		if steps[i].Params == nil {
			steps[i].Params = map[string]any{}
		}
	}
	steps = Normalize(steps)
	if err := validateGraph(steps); err != nil {
		return nil, err
	}
	return steps, nil
}

// Mirrors what a step id may be in the editor and in {{steps.<id>}}.
var stepIDPattern = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_-]{0,39}$`)

// Normalize fills what older step lists leave out. A list where no step
// names its dependencies is a chain, as every pipeline was before graphs:
// each step depends on the one before it. A step without an id gets
// "step<n>" from its position.
func Normalize(steps []Step) []Step {
	chain := true
	for _, s := range steps {
		if s.DependsOn != nil {
			chain = false
			break
		}
	}
	out := make([]Step, len(steps))
	for i, s := range steps {
		s.ID = strings.TrimSpace(s.ID)
		if s.ID == "" {
			s.ID = fmt.Sprintf("step%d", i+1)
		}
		out[i] = s
	}
	for i := range out {
		switch {
		case chain && i > 0:
			out[i].DependsOn = []string{out[i-1].ID}
		case out[i].DependsOn == nil:
			out[i].DependsOn = []string{}
		}
	}
	return out
}

// validateGraph checks ids are unique and well formed, every dependency
// names another step once, and nothing depends on itself, even indirectly.
func validateGraph(steps []Step) error {
	index := make(map[string]int, len(steps))
	for i, s := range steps {
		if !stepIDPattern.MatchString(s.ID) {
			return fmt.Errorf("%w: step %d: id %q must start with a letter and use only letters, digits, - and _ (max 40)", ErrInvalid, i+1, s.ID)
		}
		if _, dup := index[s.ID]; dup {
			return fmt.Errorf("%w: two steps are called %q", ErrInvalid, s.ID)
		}
		index[s.ID] = i
	}
	for _, s := range steps {
		seen := map[string]bool{}
		for _, d := range s.DependsOn {
			if _, ok := index[d]; !ok {
				return fmt.Errorf("%w: step %q depends on %q, which isn't a step of this pipeline", ErrInvalid, s.ID, d)
			}
			if d == s.ID {
				return fmt.Errorf("%w: step %q depends on itself", ErrInvalid, s.ID)
			}
			if seen[d] {
				return fmt.Errorf("%w: step %q lists %q twice", ErrInvalid, s.ID, d)
			}
			seen[d] = true
		}
	}
	// Depth-first search; a step met again while still on the path is a cycle.
	const (
		unvisited = iota
		onPath
		finished
	)
	state := make([]int, len(steps))
	var visit func(i int) error
	visit = func(i int) error {
		state[i] = onPath
		for _, d := range steps[i].DependsOn {
			j := index[d]
			switch state[j] {
			case onPath:
				return fmt.Errorf("%w: steps %q and %q depend on each other (a loop)", ErrInvalid, steps[i].ID, d)
			case unvisited:
				if err := visit(j); err != nil {
					return err
				}
			}
		}
		state[i] = finished
		return nil
	}
	for i := range steps {
		if state[i] == unvisited {
			if err := visit(i); err != nil {
				return err
			}
		}
	}
	return nil
}

// CheckSteps validates every step against the job catalog: the type exists,
// the project may run it and its params satisfy the schema. lookup returns
// the job's definition (an error for an unknown or retired type).
func CheckSteps(steps []Step, lookup func(jobType string) (jobs.Definition, error), hasFeature func(string) bool) error {
	for i, s := range steps {
		def, err := lookup(s.JobType)
		if err == nil {
			err = def.CheckAvailable(hasFeature)
		}
		if err == nil {
			err = def.ValidateParams(s.Params)
		}
		if err != nil {
			return fmt.Errorf("%w: step %d (%s): %v", ErrInvalid, i+1, s.JobType, err)
		}
	}
	return nil
}

// Plan is what the orchestrator does next for a running pipeline run.
type Plan struct {
	// Dispatch lists the steps (by index) to queue now, in order.
	Dispatch []int
	// Done ends the run with Status; otherwise Status is running.
	Done   bool
	Status jobs.Status
	// FailedStep is the first step that failed or was cancelled, or -1.
	FailedStep int
	// Completed counts the steps that succeeded.
	Completed int
}

// PlanRun decides a running run's next move from its steps and the status
// of each step's job (keyed by step index; a step with no entry has no job
// yet). A step starts once all its dependencies succeeded; a partial step
// counts as succeeded, as it always has. After a failure nothing new
// starts, and the run ends once the steps already going have ended.
func PlanRun(steps []Step, jobStatus map[int]jobs.Status) Plan {
	index := make(map[string]int, len(steps))
	for i, s := range steps {
		index[s.ID] = i
	}
	succeeded := func(i int) bool {
		st, ok := jobStatus[i]
		return ok && (st == jobs.StatusSucceeded || st == jobs.StatusPartial)
	}
	p := Plan{Status: jobs.StatusRunning, FailedStep: -1}
	inFlight := false
	for i := range steps {
		st, ok := jobStatus[i]
		switch {
		case !ok:
		case succeeded(i):
			p.Completed++
		case st == jobs.StatusFailed || st == jobs.StatusCancelled:
			if p.FailedStep < 0 {
				p.FailedStep = i
			}
		default:
			inFlight = true
		}
	}
	if p.FailedStep >= 0 {
		if !inFlight {
			p.Done, p.Status = true, jobStatus[p.FailedStep]
		}
		return p
	}
	if p.Completed == len(steps) {
		p.Done, p.Status = true, jobs.StatusSucceeded
		return p
	}
	for i, s := range steps {
		if _, queued := jobStatus[i]; queued {
			continue
		}
		ready := true
		for _, d := range s.DependsOn {
			if !succeeded(index[d]) {
				ready = false
				break
			}
		}
		if ready {
			p.Dispatch = append(p.Dispatch, i)
		}
	}
	return p
}
