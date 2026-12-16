package pipelines

import (
	"errors"
	"reflect"
	"strings"
	"testing"
	"time"
)

func TestParseParameters(t *testing.T) {
	ps, err := ParseParameters([]byte(`[{"name":"day","default":"2026-01-01","description":"Which day"},{"name":"min_rows","default":"10"}]`))
	if err != nil {
		t.Fatal(err)
	}
	if len(ps) != 2 || ps[0].Name != "day" || ps[1].Default != "10" {
		t.Fatalf("parsed %+v", ps)
	}
	if ps, err := ParseParameters(nil); err != nil || ps == nil || len(ps) != 0 {
		t.Errorf("no parameters: %v %v", ps, err)
	}
	for name, raw := range map[string]string{
		"bad name":  `[{"name":"Day","default":"x"}]`,
		"duplicate": `[{"name":"a","default":"x"},{"name":"a","default":"y"}]`,
		"no name":   `[{"default":"x"}]`,
		"extra":     `[{"name":"a","default":"x","type":"int"}]`,
		"too many":  `[` + strings.Repeat(`{"name":"a","default":""},`, MaxParameters) + `{"name":"b","default":""}]`,
	} {
		if _, err := ParseParameters([]byte(raw)); !errors.Is(err, ErrInvalid) {
			t.Errorf("%s: want ErrInvalid, got %v", name, err)
		}
	}
}

func TestCheckReferences(t *testing.T) {
	params := []Parameter{{Name: "day", Default: "2026-01-01"}}
	ok := []Step{{ID: "a", Params: map[string]any{
		"sql":     "select * from sales where day = '{{ params.day }}' and loaded <= '{{run.date}}'",
		"columns": []any{"x", "{{params.day}}"},
		"limit":   float64(5),
	}}}
	if err := CheckReferences(ok, params); err != nil {
		t.Errorf("valid references refused: %v", err)
	}
	for name, s := range map[string]string{
		"unknown parameter": "{{params.month}}",
		"unknown run value": "{{run.weather}}",
	} {
		steps := []Step{{ID: "a", Params: map[string]any{"sql": s}}}
		if err := CheckReferences(steps, params); !errors.Is(err, ErrInvalid) {
			t.Errorf("%s: want ErrInvalid, got %v", name, err)
		}
	}
	// Other braces are left alone (e.g. a JSON literal in SQL).
	if err := CheckReferences([]Step{{ID: "a", Params: map[string]any{"sql": "select '{{x}}'"}}}, nil); err != nil {
		t.Errorf("unrelated braces refused: %v", err)
	}
}

func TestResolveValues(t *testing.T) {
	params := []Parameter{{Name: "day", Default: "2026-01-01"}, {Name: "min_rows", Default: "10"}}
	got, err := ResolveValues(params, map[string]any{"min_rows": float64(25)})
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(got, map[string]string{"day": "2026-01-01", "min_rows": "25"}) {
		t.Errorf("values = %v", got)
	}
	if _, err := ResolveValues(params, map[string]any{"month": "may"}); !errors.Is(err, ErrInvalid) {
		t.Errorf("unknown parameter: %v", err)
	}
	if _, err := ResolveValues(params, map[string]any{"day": map[string]any{}}); !errors.Is(err, ErrInvalid) {
		t.Errorf("non-scalar value: %v", err)
	}
	if got, _ := ResolveValues(params, map[string]any{"day": true}); got["day"] != "true" {
		t.Errorf("bool = %q", got["day"])
	}
}

func TestSubstitute(t *testing.T) {
	steps := []Step{{ID: "a", DependsOn: []string{}, Params: map[string]any{
		"sql":     "where day = '{{ params.day }}' and run = '{{run.date}}'",
		"output":  "sales_{{params.day}}",
		"columns": []any{"{{params.day}}", "y"},
		"limit":   float64(5),
	}}}
	now := time.Date(2026, 12, 16, 23, 30, 0, 0, time.FixedZone("x", 3600))
	got := Substitute(steps, map[string]string{"day": "may"}, now)
	want := map[string]any{
		"sql":     "where day = 'may' and run = '2026-12-16'",
		"output":  "sales_may",
		"columns": []any{"may", "y"},
		"limit":   float64(5),
	}
	if !reflect.DeepEqual(got[0].Params, want) {
		t.Errorf("params = %#v", got[0].Params)
	}
	if steps[0].Params["output"] != "sales_{{params.day}}" {
		t.Error("Substitute changed the steps it was given")
	}
}
