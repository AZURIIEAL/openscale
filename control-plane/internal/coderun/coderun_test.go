package coderun

import (
	"encoding/json"
	"errors"
	"strings"
	"testing"
)

func TestDefinitionsAreAdminOnlyPipelineSteps(t *testing.T) {
	defs := Definitions()
	if len(defs) != 2 || defs[0].Type != JobPython || defs[1].Type != JobNotebook {
		t.Fatalf("defs = %+v", defs)
	}
	for _, d := range defs {
		if !d.AdminOnly || !d.PipelineOnly || !d.Listed {
			t.Errorf("%s: flags %+v", d.Type, d)
		}
		if err := d.ValidateParams(map[string]any{}); err == nil {
			t.Errorf("%s accepted no params", d.Type)
		}
	}
	if err := defs[0].ValidateParams(map[string]any{"code": "print(1)"}); err != nil {
		t.Errorf("python step refused: %v", err)
	}
	// The forms edit these with a code editor and a notebook picker.
	if defs[0].ParamsSchema[0].Format != "python" || defs[1].ParamsSchema[0].Format != "notebook" {
		t.Errorf("formats: %+v / %+v", defs[0].ParamsSchema[0], defs[1].ParamsSchema[0])
	}
	if !IsCodeJob(JobNotebook) || IsCodeJob("validate") {
		t.Error("IsCodeJob")
	}
}

func TestNotebookPath(t *testing.T) {
	got, err := NotebookPath("sales", " reports/daily.ipynb ")
	if err != nil || got != "projects/sales/reports/daily.ipynb" {
		t.Fatalf("got %q, %v", got, err)
	}
	for _, bad := range []string{"", "../other/x.ipynb", "/etc/x.ipynb", "a/../../x.ipynb", "x.py", `a\..\x.ipynb`} {
		if _, err := NotebookPath("sales", bad); !errors.Is(err, ErrInvalid) {
			t.Errorf("%q: want ErrInvalid, got %v", bad, err)
		}
	}
}

func TestCodeCells(t *testing.T) {
	nb := `{"cells":[
		{"cell_type":"markdown","source":["# Title"]},
		{"cell_type":"code","source":["import pandas as pd\n","x = 1"]},
		{"cell_type":"code","source":"   "},
		{"cell_type":"code","source":"print(x)"}],"nbformat":4}`
	cells, err := CodeCells([]byte(nb))
	if err != nil {
		t.Fatal(err)
	}
	if len(cells) != 2 || cells[0] != "import pandas as pd\nx = 1" || cells[1] != "print(x)" {
		t.Fatalf("cells = %q", cells)
	}
	if _, err := CodeCells([]byte(`{"cells":[]}`)); !errors.Is(err, ErrInvalid) {
		t.Errorf("empty notebook: %v", err)
	}
}

func TestSetupCode(t *testing.T) {
	code := SetupCode("sales", "osk_abc", map[string]string{"region": "e\"u"})
	for _, want := range []string{
		"import openscale.notebook as openscale",
		`openscale.configure(project="sales", token="osk_abc")`,
		`params = {"region": "e\"u"}`,
	} {
		if !strings.Contains(code, want) {
			t.Errorf("setup code lacks %q:\n%s", want, code)
		}
	}
}

func frame(t *testing.T, channel, msgType, parent string, content map[string]any) []byte {
	t.Helper()
	b, err := json.Marshal(map[string]any{
		"channel": channel, "header": map[string]any{"msg_type": msgType},
		"parent_header": map[string]any{"msg_id": parent}, "content": content,
	})
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func TestCollector(t *testing.T) {
	c := NewCollector("m1")
	feed := []struct {
		f    []byte
		done bool
	}{
		{frame(t, "iopub", "status", "m1", map[string]any{"execution_state": "busy"}), false},
		{frame(t, "iopub", "stream", "other", map[string]any{"name": "stdout", "text": "not ours\n"}), false},
		{frame(t, "iopub", "stream", "m1", map[string]any{"name": "stdout", "text": "loading\r50%\r100%\ndone\n"}), false},
		{frame(t, "iopub", "execute_result", "m1", map[string]any{"data": map[string]any{"text/plain": "42"}}), false},
		{frame(t, "shell", "execute_reply", "m1", map[string]any{"status": "ok"}), false},
		{frame(t, "iopub", "status", "m1", map[string]any{"execution_state": "idle"}), true},
	}
	var lines []string
	for i, step := range feed {
		got, done := c.Feed(step.f)
		lines = append(lines, got...)
		if done != step.done {
			t.Fatalf("frame %d: done = %v", i, done)
		}
	}
	if strings.Join(lines, "|") != "100%|done|42" {
		t.Errorf("lines = %q", lines)
	}
	if c.Err() != nil {
		t.Errorf("err = %v", c.Err())
	}
}

func TestCollectorError(t *testing.T) {
	c := NewCollector("m1")
	c.Feed(frame(t, "iopub", "error", "m1", map[string]any{
		"ename": "KeyError", "evalue": "'fare'",
		"traceback": []any{"\x1b[0;31mKeyError\x1b[0m Traceback", "\x1b[1mline 3\x1b[0m"},
	}))
	lines, _ := c.Feed(frame(t, "shell", "execute_reply", "m1", map[string]any{"status": "error"}))
	_, done := c.Feed(frame(t, "iopub", "status", "m1", map[string]any{"execution_state": "idle"}))
	if !done || c.Err() == nil || c.Err().Error() != "KeyError: 'fare'" {
		t.Fatalf("done %v err %v", done, c.Err())
	}
	_ = lines
	if got := strings.Join(c.Traceback(), "\n"); got != "KeyError Traceback\nline 3" {
		t.Errorf("traceback = %q", got)
	}
}
