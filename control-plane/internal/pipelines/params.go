package pipelines

import (
	"bytes"
	"encoding/json"
	"fmt"
	"regexp"
	"strconv"
	"time"
)

// MaxParameters caps how many parameters one pipeline declares.
const MaxParameters = 20

// Parameter is a value a pipeline takes per run, used in any step's text
// params as {{params.<name>}}. Every parameter has a default: scheduled
// runs have no one to ask, and a run started by hand may leave it out.
type Parameter struct {
	Name        string `json:"name"`
	Default     string `json:"default"`
	Description string `json:"description,omitempty"`
}

var parameterName = regexp.MustCompile(`^[a-z][a-z0-9_]{0,39}$`)

// reference matches {{params.x}} and {{run.x}}, spaces allowed inside the
// braces. Other {{...}} text is not ours and is left as it is.
var reference = regexp.MustCompile(`\{\{\s*(params|run)\.([A-Za-z0-9_]+)\s*\}\}`)

// runValues are what {{run.<name>}} offers, computed when a run starts.
var runValues = map[string]func(time.Time) string{
	"date": func(t time.Time) string { return t.UTC().Format("2006-01-02") },
}

// ParseParameters decodes a pipeline's parameter list strictly. Absent or
// null means none.
func ParseParameters(raw json.RawMessage) ([]Parameter, error) {
	out := []Parameter{}
	if len(bytes.TrimSpace(raw)) == 0 || string(bytes.TrimSpace(raw)) == "null" {
		return out, nil
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&out); err != nil {
		return nil, fmt.Errorf("%w: parameters must be a list of {name, default, description}: %v", ErrInvalid, err)
	}
	if len(out) > MaxParameters {
		return nil, fmt.Errorf("%w: a pipeline takes at most %d parameters", ErrInvalid, MaxParameters)
	}
	seen := map[string]bool{}
	for i, p := range out {
		if !parameterName.MatchString(p.Name) {
			return nil, fmt.Errorf("%w: parameter %d: name %q must start with a lowercase letter and use only lowercase letters, digits and _", ErrInvalid, i+1, p.Name)
		}
		if seen[p.Name] {
			return nil, fmt.Errorf("%w: two parameters are called %q", ErrInvalid, p.Name)
		}
		seen[p.Name] = true
	}
	return out, nil
}

// CheckReferences refuses a {{params.x}} that names no declared parameter
// and a {{run.x}} that isn't offered, in any step's params.
func CheckReferences(steps []Step, params []Parameter) error {
	declared := map[string]bool{}
	for _, p := range params {
		declared[p.Name] = true
	}
	for _, s := range steps {
		var bad error
		walkStrings(s.Params, func(v string) string {
			for _, m := range reference.FindAllStringSubmatch(v, -1) {
				switch {
				case bad != nil:
				case m[1] == "params" && !declared[m[2]]:
					bad = fmt.Errorf("%w: step %q uses {{params.%s}}, but the pipeline has no parameter %q", ErrInvalid, s.ID, m[2], m[2])
				case m[1] == "run" && runValues[m[2]] == nil:
					bad = fmt.Errorf("%w: step %q uses {{run.%s}}; only {{run.date}} is offered", ErrInvalid, s.ID, m[2])
				}
			}
			return v
		})
		if bad != nil {
			return bad
		}
	}
	return nil
}

// ResolveValues gives every parameter its value for one run: the one given
// (a string, number or boolean), else its default. Naming a parameter the
// pipeline doesn't have is refused.
func ResolveValues(params []Parameter, given map[string]any) (map[string]string, error) {
	out := make(map[string]string, len(params))
	for _, p := range params {
		out[p.Name] = p.Default
	}
	for name, v := range given {
		if _, ok := out[name]; !ok {
			return nil, fmt.Errorf("%w: the pipeline has no parameter %q", ErrInvalid, name)
		}
		switch v := v.(type) {
		case string:
			out[name] = v
		case float64:
			out[name] = strconv.FormatFloat(v, 'f', -1, 64)
		case bool:
			out[name] = strconv.FormatBool(v)
		default:
			return nil, fmt.Errorf("%w: parameter %q must be text, a number or true/false", ErrInvalid, name)
		}
	}
	return out, nil
}

// Defaults is every parameter at its default: what a scheduled run uses,
// and what a definition is checked with when saved.
func Defaults(params []Parameter) map[string]string {
	out, _ := ResolveValues(params, nil)
	return out
}

// Substitute returns a copy of steps with every {{params.x}} and {{run.x}}
// in their text params replaced, for a run starting at now. References
// with no value are left as written (CheckReferences refuses those).
func Substitute(steps []Step, values map[string]string, now time.Time) []Step {
	out := make([]Step, len(steps))
	for i, s := range steps {
		s.Params = walkStrings(s.Params, func(v string) string {
			return reference.ReplaceAllStringFunc(v, func(ref string) string {
				m := reference.FindStringSubmatch(ref)
				if m[1] == "params" {
					if val, ok := values[m[2]]; ok {
						return val
					}
				} else if f := runValues[m[2]]; f != nil {
					return f(now)
				}
				return ref
			})
		}).(map[string]any)
		s.DependsOn = append([]string{}, s.DependsOn...)
		out[i] = s
	}
	return out
}

// walkStrings returns a copy of v (JSON-shaped: maps, lists, scalars) with
// f applied to every string in it.
func walkStrings(v any, f func(string) string) any {
	switch v := v.(type) {
	case string:
		return f(v)
	case map[string]any:
		out := make(map[string]any, len(v))
		for k, x := range v {
			out[k] = walkStrings(x, f)
		}
		return out
	case []any:
		out := make([]any, len(v))
		for i, x := range v {
			out[i] = walkStrings(x, f)
		}
		return out
	default:
		return v
	}
}
