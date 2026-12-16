// Package coderun is the pure part of pipeline steps that run a person's
// own code: a Python step (code typed into the step) and a notebook step (a
// notebook from the project's folder, run top to bottom). The control-plane
// runs them on the notebook server's kernels, never in the worker, which
// holds lake credentials for every project; the kernel reaches data only
// through the control-plane, as the user the step runs as.
package coderun

import (
	"encoding/json"
	"errors"
	"fmt"
	"path"
	"regexp"
	"sort"
	"strings"

	"github.com/AZURIIEAL/openscale/control-plane/internal/jobs"
)

// ErrInvalid wraps every reason a step can't be run as given.
var ErrInvalid = errors.New("invalid code step")

const (
	JobPython   = "python"
	JobNotebook = "notebook"
)

// Timeouts, in minutes.
const (
	DefaultTimeoutMinutes = 30
	MaxTimeoutMinutes     = 360
)

func timeoutParam() jobs.ParamSpec {
	return jobs.ParamSpec{
		Name: "timeout_minutes", Type: "integer", Label: "Time limit (minutes)",
		Description: "The step is stopped and fails if it runs longer.",
		Default:     float64(DefaultTimeoutMinutes), Min: float64(1), Max: float64(MaxTimeoutMinutes),
	}
}

// Definitions are the catalog entries for the two code steps. Only
// instance admins may add them (they run code on the notebook server), and
// they run only as pipeline steps.
func Definitions() []jobs.Definition {
	return []jobs.Definition{
		{
			Type: JobPython, Label: "Python", Stage: "Code", Listed: true, AdminOnly: true, PipelineOnly: true,
			Description: "Run Python on the notebook server: read datasets, compute anything, save the result as a dataset.",
			ParamsSchema: []jobs.ParamSpec{
				{
					Name: "code", Type: "text", Label: "Code", Required: true, Format: "python",
					Description: "openscale.dataset('name') reads a dataset, openscale.sql('...') queries them, " +
						"openscale.save(df, 'name') saves a DataFrame as a dataset, and params['x'] holds the run's parameters.",
				},
				timeoutParam(),
			},
		},
		{
			Type: JobNotebook, Label: "Notebook", Stage: "Code", Listed: true, AdminOnly: true, PipelineOnly: true,
			Description: "Run one of the project's notebooks from top to bottom; it stops at the first cell that fails.",
			ParamsSchema: []jobs.ParamSpec{
				{
					Name: "notebook", Type: "string", Label: "Notebook", Required: true, Format: "notebook",
					Description: "Its path in the project's notebooks, e.g. clean_trips.ipynb.",
				},
				timeoutParam(),
			},
		},
	}
}

// Lookup returns the code step definition for jobType, if it is one.
func Lookup(jobType string) (jobs.Definition, bool) {
	for _, d := range Definitions() {
		if d.Type == jobType {
			return d, true
		}
	}
	return jobs.Definition{}, false
}

// IsCodeJob reports whether jobType is a code step.
func IsCodeJob(jobType string) bool {
	_, ok := Lookup(jobType)
	return ok
}

// TimeoutMinutes reads a step's time limit, defaulting and clamping it.
func TimeoutMinutes(params map[string]any) int {
	n, ok := params["timeout_minutes"].(float64)
	if !ok || n < 1 {
		return DefaultTimeoutMinutes
	}
	return min(int(n), MaxTimeoutMinutes)
}

// NotebookPath turns a notebook named in a step into its path on the
// notebook server. It must stay inside the project's own folder.
func NotebookPath(projectSlug, rel string) (string, error) {
	rel = strings.TrimSpace(rel)
	switch {
	case rel == "":
		return "", fmt.Errorf("%w: name the notebook to run", ErrInvalid)
	case strings.ContainsAny(rel, `\`) || strings.HasPrefix(rel, "/"):
		return "", fmt.Errorf("%w: %q: use a path inside the project's notebooks, like reports/daily.ipynb", ErrInvalid, rel)
	case !strings.HasSuffix(rel, ".ipynb"):
		return "", fmt.Errorf("%w: %q isn't a notebook (.ipynb)", ErrInvalid, rel)
	}
	for _, part := range strings.Split(rel, "/") {
		if part == ".." || part == "." || part == "" {
			return "", fmt.Errorf("%w: %q: use a path inside the project's notebooks, like reports/daily.ipynb", ErrInvalid, rel)
		}
	}
	return path.Join("projects", projectSlug, rel), nil
}

// CodeCells returns the non-empty code cells of an .ipynb document, in order.
func CodeCells(ipynb []byte) ([]string, error) {
	var nb struct {
		Cells []struct {
			CellType string          `json:"cell_type"`
			Source   json.RawMessage `json:"source"`
		} `json:"cells"`
	}
	if err := json.Unmarshal(ipynb, &nb); err != nil {
		return nil, fmt.Errorf("%w: not a notebook: %v", ErrInvalid, err)
	}
	var out []string
	for _, c := range nb.Cells {
		if c.CellType != "code" {
			continue
		}
		// nbformat allows a string or a list of lines.
		var one string
		if err := json.Unmarshal(c.Source, &one); err != nil {
			var lines []string
			if err := json.Unmarshal(c.Source, &lines); err != nil {
				return nil, fmt.Errorf("%w: a cell's source is neither text nor lines", ErrInvalid)
			}
			one = strings.Join(lines, "")
		}
		if strings.TrimSpace(one) != "" {
			out = append(out, one)
		}
	}
	if len(out) == 0 {
		return nil, fmt.Errorf("%w: the notebook has no code to run", ErrInvalid)
	}
	return out, nil
}

// SetupCode connects a fresh kernel to the project as the step's user and
// makes the run's parameters available as `params`.
func SetupCode(projectSlug, token string, params map[string]string) string {
	q := func(s string) string { b, _ := json.Marshal(s); return string(b) }
	keys := make([]string, 0, len(params))
	for k := range params {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	items := make([]string, len(keys))
	for i, k := range keys {
		items[i] = q(k) + ": " + q(params[k])
	}
	return "import openscale.notebook as openscale\n" +
		"openscale.configure(project=" + q(projectSlug) + ", token=" + q(token) + ")\n" +
		"params = {" + strings.Join(items, ", ") + "}\n"
}

// ExecuteRequest is a kernel execute_request for code, as a JSON frame for
// Jupyter's kernel channels WebSocket.
func ExecuteRequest(msgID, session, code string) []byte {
	b, _ := json.Marshal(map[string]any{
		"channel": "shell",
		"header": map[string]any{
			"msg_id": msgID, "session": session, "username": "openscale",
			"msg_type": "execute_request", "version": "5.3",
		},
		"parent_header": map[string]any{},
		"metadata":      map[string]any{},
		"content": map[string]any{
			"code": code, "silent": false, "store_history": false,
			"user_expressions": map[string]any{}, "allow_stdin": false, "stop_on_error": true,
		},
		"buffers": []any{},
	})
	return b
}

var ansi = regexp.MustCompile("\x1b\\[[0-9;]*[A-Za-z]")

// StripANSI removes terminal colour codes (tracebacks are coloured).
func StripANSI(s string) string { return ansi.ReplaceAllString(s, "") }

// Collector follows one execute_request through the kernel's messages:
// its output becomes log lines, and it is done once the kernel has both
// replied and gone idle (so no output is still on its way).
type Collector struct {
	msgID     string
	replied   bool
	idle      bool
	err       error
	traceback []string
	partial   string
}

func NewCollector(msgID string) *Collector { return &Collector{msgID: msgID} }

type kernelMsg struct {
	Header struct {
		MsgType string `json:"msg_type"`
	} `json:"header"`
	ParentHeader struct {
		MsgID string `json:"msg_id"`
	} `json:"parent_header"`
	Content struct {
		Name           string         `json:"name"`
		Text           string         `json:"text"`
		Data           map[string]any `json:"data"`
		Status         string         `json:"status"`
		ExecutionState string         `json:"execution_state"`
		Ename          string         `json:"ename"`
		Evalue         string         `json:"evalue"`
		Traceback      []string       `json:"traceback"`
	} `json:"content"`
}

// Feed takes one frame and returns the log lines it adds and whether the
// request is done. Frames for other requests are ignored.
func (c *Collector) Feed(frame []byte) (lines []string, done bool) {
	var m kernelMsg
	if err := json.Unmarshal(frame, &m); err != nil || m.ParentHeader.MsgID != c.msgID {
		return nil, c.done()
	}
	switch m.Header.MsgType {
	case "stream":
		lines = c.text(m.Content.Text)
	case "execute_result", "display_data":
		if text, ok := m.Content.Data["text/plain"].(string); ok {
			lines = splitLines(text)
		} else if len(m.Content.Data) > 0 {
			lines = []string{"(" + firstKey(m.Content.Data) + " output)"}
		}
	case "error":
		c.err = fmt.Errorf("%s: %s", m.Content.Ename, m.Content.Evalue)
		for _, t := range m.Content.Traceback {
			c.traceback = append(c.traceback, splitLines(StripANSI(t))...)
		}
	case "execute_reply":
		c.replied = true
		if m.Content.Status == "aborted" && c.err == nil {
			c.err = errors.New("the kernel aborted the code")
		}
	case "status":
		if m.Content.ExecutionState == "idle" {
			c.idle = true
		}
	}
	if c.done() && c.partial != "" {
		lines = append(lines, c.partial)
		c.partial = ""
	}
	return lines, c.done()
}

func (c *Collector) done() bool { return c.replied && c.idle }

// Err is the code's exception, if it raised one.
func (c *Collector) Err() error { return c.err }

// Traceback is the exception's traceback, colour codes removed.
func (c *Collector) Traceback() []string { return c.traceback }

// text keeps an unfinished line until its newline arrives, and keeps only
// the last state of a line redrawn with \r (progress bars).
func (c *Collector) text(s string) []string {
	s = c.partial + s
	parts := strings.Split(s, "\n")
	c.partial = lastRedraw(parts[len(parts)-1])
	var out []string
	for _, p := range parts[:len(parts)-1] {
		out = append(out, lastRedraw(p))
	}
	return out
}

func lastRedraw(line string) string {
	if i := strings.LastIndex(strings.TrimRight(line, "\r"), "\r"); i >= 0 {
		return strings.TrimRight(line[i+1:], "\r")
	}
	return strings.TrimRight(line, "\r")
}

func splitLines(s string) []string {
	return strings.Split(strings.TrimRight(s, "\n"), "\n")
}

func firstKey(m map[string]any) string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return keys[0]
}
