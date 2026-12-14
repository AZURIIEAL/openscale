package suggestions

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
)

func raw(s string) json.RawMessage { return json.RawMessage(s) }

func TestNormalizeAcceptsEachKind(t *testing.T) {
	for _, in := range []Input{
		{Kind: KindSavedQuery, Target: "top_continents", Title: "Rank continents", Change: raw(`{"sql":" SELECT 1 ","chart":{"type":"bar","x":"a","y":"b"}}`)},
		{Kind: KindDatasetRules, Target: "penguins", Title: "Flag missing mass", Change: raw(`{"rules":[{"id":"no_mass","tier":"quarantine","when":"body_mass_g IS NULL"}]}`)},
		{Kind: KindPipeline, Target: "nightly", Title: "Refresh nightly", Rationale: "Data lands at 1am.", Change: raw(`{"description":"d","schedule":"@daily","steps":[{"jobType":"validate","params":{"dataset":"x"}}]}`)},
	} {
		out, err := in.Normalize()
		if err != nil {
			t.Errorf("%s: %v", in.Kind, err)
			continue
		}
		if !json.Valid(out.Change) {
			t.Errorf("%s: change %s", in.Kind, out.Change)
		}
	}
	out, _ := Input{Kind: KindSavedQuery, Target: "q", Title: "  T  ", Change: raw(`{"sql":"  SELECT 1  "}`)}.Normalize()
	if out.Title != "T" || !strings.Contains(string(out.Change), `"sql":"SELECT 1"`) {
		t.Errorf("trimmed: %+v %s", out, out.Change)
	}
}

func TestNormalizeRefusesBadInput(t *testing.T) {
	ok := Input{Kind: KindSavedQuery, Target: "q", Title: "T", Change: raw(`{"sql":"SELECT 1"}`)}
	cases := map[string]func(Input) Input{
		"kind":        func(in Input) Input { in.Kind = "drop_everything"; return in },
		"target":      func(in Input) Input { in.Target = "Bad Name"; return in },
		"no title":    func(in Input) Input { in.Title = " "; return in },
		"long title":  func(in Input) Input { in.Title = strings.Repeat("x", 201); return in },
		"long why":    func(in Input) Input { in.Rationale = strings.Repeat("x", 4001); return in },
		"not json":    func(in Input) Input { in.Change = raw(`{`); return in },
		"write sql":   func(in Input) Input { in.Change = raw(`{"sql":"DELETE FROM t"}`); return in },
		"extra field": func(in Input) Input { in.Change = raw(`{"sql":"SELECT 1","drop":true}`); return in },
		"bad rule": func(in Input) Input {
			in.Kind, in.Change = KindDatasetRules, raw(`{"rules":[{"id":"x","tier":"explode","when":"1=1"}]}`)
			return in
		},
		"no steps": func(in Input) Input { in.Kind, in.Change = KindPipeline, raw(`{"steps":[]}`); return in },
		"bad schedule": func(in Input) Input {
			in.Kind, in.Change = KindPipeline, raw(`{"schedule":"* * * * *","steps":[{"jobType":"validate"}]}`)
			return in
		},
		"pipeline name": func(in Input) Input {
			in.Kind, in.Target, in.Change = KindPipeline, "Nightly!", raw(`{"steps":[{"jobType":"validate"}]}`)
			return in
		},
	}
	for name, mutate := range cases {
		if _, err := mutate(ok).Normalize(); !errors.Is(err, ErrInvalid) {
			t.Errorf("%s: got %v, want ErrInvalid", name, err)
		}
	}
}

func TestApplyRequest(t *testing.T) {
	q := Suggestion{Kind: KindSavedQuery, Target: "q", Change: raw(`{"sql":"SELECT 1"}`)}
	if r := ApplyRequest(q); r.Method != "PUT" || r.Path != "/saved-queries/q" || string(r.Body) != `{"sql":"SELECT 1"}` || r.FallbackMethod != "" {
		t.Errorf("saved query: %+v", r)
	}
	rules := Suggestion{Kind: KindDatasetRules, Target: "penguins", Change: raw(`{"rules":[]}`)}
	if r := ApplyRequest(rules); r.Method != "PUT" || r.Path != "/datasets/penguins/rules" {
		t.Errorf("rules: %+v", r)
	}
	// A pipeline replaces one that exists, or is created with its name.
	p := Suggestion{Kind: KindPipeline, Target: "nightly", Change: raw(`{"description":"d","steps":[{"jobType":"validate","params":{}}]}`)}
	r := ApplyRequest(p)
	if r.Method != "PUT" || r.Path != "/pipelines/nightly" || r.FallbackMethod != "POST" || r.FallbackPath != "/pipelines" {
		t.Fatalf("pipeline: %+v", r)
	}
	var body map[string]any
	if err := json.Unmarshal(r.FallbackBody, &body); err != nil || body["name"] != "nightly" || body["description"] != "d" {
		t.Errorf("fallback body %s", r.FallbackBody)
	}
}
