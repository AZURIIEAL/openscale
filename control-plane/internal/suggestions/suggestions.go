// Package suggestions is how an agent changes a project without acting on
// its own: it proposes a change as data, and a person with the right role
// applies or dismisses it. A suggestion is a kind, a target (what it
// changes, by name) and the change itself, which is exactly the body of the
// API request that applying it sends -- as the person applying, so their
// role decides, through the same route the screens use.
package suggestions

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/AZURIIEAL/openscale/control-plane/internal/datasets"
	"github.com/AZURIIEAL/openscale/control-plane/internal/pipelines"
	"github.com/AZURIIEAL/openscale/control-plane/internal/queries"
	"github.com/AZURIIEAL/openscale/control-plane/internal/schedule"
)

// Kinds of change an agent may propose.
const (
	// KindSavedQuery creates or replaces a saved query (and its chart).
	KindSavedQuery = "saved_query"
	// KindDatasetRules replaces a dataset's quality rules.
	KindDatasetRules = "dataset_rules"
	// KindPipeline creates or replaces a pipeline.
	KindPipeline = "pipeline"
)

// Kinds lists them, in the order they are documented.
var Kinds = []string{KindSavedQuery, KindDatasetRules, KindPipeline}

// Statuses.
const (
	StatusPending   = "pending"
	StatusApplied   = "applied"
	StatusDismissed = "dismissed"
)

// MaxPending bounds the open suggestions per project, so a looping agent
// cannot bury the people who review them.
const MaxPending = 50

// ErrInvalid wraps every validation error.
var ErrInvalid = errors.New("invalid suggestion")

func invalid(format string, args ...any) error {
	return fmt.Errorf("%w: "+format, append([]any{ErrInvalid}, args...)...)
}

// Input is a proposal as it arrives.
type Input struct {
	Kind      string          `json:"kind"`
	Target    string          `json:"target"`
	Title     string          `json:"title"`
	Rationale string          `json:"rationale"`
	Change    json.RawMessage `json:"change"`
}

// Person is who proposed or decided.
type Person struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Email string `json:"email"`
}

// Suggestion is a stored proposal.
type Suggestion struct {
	ID         string          `json:"id"`
	ProjectID  string          `json:"projectId"`
	Kind       string          `json:"kind"`
	Target     string          `json:"target"`
	Title      string          `json:"title"`
	Rationale  string          `json:"rationale"`
	Change     json.RawMessage `json:"change"`
	Status     string          `json:"status"`
	ProposedBy Person          `json:"proposedBy"`
	DecidedBy  *Person         `json:"decidedBy,omitempty"`
	DecidedAt  *time.Time      `json:"decidedAt,omitempty"`
	// LastError is why the last attempt to apply it failed.
	LastError *string   `json:"lastError,omitempty"`
	CreatedAt time.Time `json:"createdAt"`
}

var targetPattern = regexp.MustCompile(`^[a-z][a-z0-9_]{0,62}$`)

// strict decodes raw into v, refusing unknown fields.
func strict(raw json.RawMessage, v any) error {
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	return dec.Decode(v)
}

// Normalize checks a proposal and returns it trimmed, its change in the
// exact shape the API takes. Checks that need the project's current state
// (the dataset's columns, the job catalog) happen when it is applied.
func (in Input) Normalize() (Input, error) {
	in.Kind = strings.TrimSpace(in.Kind)
	in.Target = strings.TrimSpace(in.Target)
	in.Title = strings.TrimSpace(in.Title)
	in.Rationale = strings.TrimSpace(in.Rationale)
	switch {
	case !targetPattern.MatchString(in.Target):
		return in, invalid("target must be a name: lowercase letters, digits and underscores, starting with a letter")
	case in.Title == "" || len(in.Title) > 200:
		return in, invalid("title must be 1 to 200 characters")
	case len(in.Rationale) > 4000:
		return in, invalid("rationale must be at most 4000 characters")
	case !json.Valid(in.Change):
		return in, invalid("change must be a JSON object")
	}

	var change any
	switch in.Kind {
	case KindSavedQuery:
		var c struct {
			SQL   string         `json:"sql"`
			Chart *queries.Chart `json:"chart,omitempty"`
		}
		if err := strict(in.Change, &c); err != nil {
			return in, invalid("a saved_query change is {sql, chart?}: %v", err)
		}
		sql, chart, err := queries.Normalize(in.Target, c.SQL, c.Chart)
		if err != nil {
			return in, invalid("%v", err)
		}
		c.SQL, c.Chart = sql, chart
		change = c
	case KindDatasetRules:
		var c struct {
			Rules json.RawMessage `json:"rules"`
		}
		if err := strict(in.Change, &c); err != nil || c.Rules == nil {
			return in, invalid("a dataset_rules change is {rules: [...]}")
		}
		rules, err := datasets.ParseRules(c.Rules, nil)
		if err != nil {
			return in, invalid("%v", err)
		}
		change = map[string]any{"rules": rules}
	case KindPipeline:
		if err := pipelines.ValidateName(in.Target); err != nil {
			return in, invalid("%v", err)
		}
		var c struct {
			Description string          `json:"description"`
			Schedule    string          `json:"schedule,omitempty"`
			Steps       json.RawMessage `json:"steps"`
			Parameters  json.RawMessage `json:"parameters,omitempty"`
		}
		if err := strict(in.Change, &c); err != nil || c.Steps == nil {
			return in, invalid("a pipeline change is {description?, schedule?, steps: [...], parameters?: [...]}")
		}
		steps, err := pipelines.ParseSteps(c.Steps)
		if err != nil {
			return in, invalid("%v", err)
		}
		params, err := pipelines.ParseParameters(c.Parameters)
		if err == nil {
			err = pipelines.CheckReferences(steps, params)
		}
		if err != nil {
			return in, invalid("%v", err)
		}
		if len(params) > 0 {
			c.Parameters, _ = json.Marshal(params)
		} else {
			c.Parameters = nil
		}
		c.Schedule = strings.TrimSpace(c.Schedule)
		if c.Schedule != "" {
			if _, err := schedule.Parse(c.Schedule); err != nil {
				return in, invalid("%v", err)
			}
		}
		raw, _ := json.Marshal(steps)
		c.Description, c.Steps = strings.TrimSpace(c.Description), raw
		change = c
	default:
		return in, invalid("kind must be one of %s", strings.Join(Kinds, ", "))
	}
	in.Change, _ = json.Marshal(change)
	return in, nil
}

// Request is the API request that applies a suggestion, relative to its
// project (/api/projects/{p}). When the first answers 404, the fallback is
// sent instead (a pipeline that does not exist yet is created).
type Request struct {
	Method, Path string
	Body         json.RawMessage

	FallbackMethod, FallbackPath string
	FallbackBody                 json.RawMessage
}

// ApplyRequest is the request that applies s.
func ApplyRequest(s Suggestion) Request {
	target := url.PathEscape(s.Target)
	switch s.Kind {
	case KindSavedQuery:
		return Request{Method: "PUT", Path: "/saved-queries/" + target, Body: s.Change}
	case KindDatasetRules:
		return Request{Method: "PUT", Path: "/datasets/" + target + "/rules", Body: s.Change}
	case KindPipeline:
		var body map[string]any
		_ = json.Unmarshal(s.Change, &body)
		if body == nil {
			body = map[string]any{}
		}
		body["name"] = s.Target
		create, _ := json.Marshal(body)
		return Request{
			Method: "PUT", Path: "/pipelines/" + target, Body: s.Change,
			FallbackMethod: "POST", FallbackPath: "/pipelines", FallbackBody: create,
		}
	}
	return Request{}
}
