// Package mlflow is the control-plane's read-only client for the MLflow
// tracking server. MLflow stays the store (the worker's train job logs to
// it), but the browser never talks to it: the ML Workbench screen reads
// runs through /api/projects/{p}/ml, so project scoping and roles are
// OpenScale's, like every other screen.
//
// A project's runs are the ones in its experiment, `openscale/<slug>`
// (worker/jobs/train.py). Slugs never change, so the name is stable.
package mlflow

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

var (
	// ErrNotFound: no such run in this project's experiment.
	ErrNotFound = errors.New("mlflow: not found")
	// ErrUnavailable: the tracking server couldn't be reached or failed.
	ErrUnavailable = errors.New("mlflow: tracking server unavailable")
)

// maxRuns bounds one listing; the screen shows the most recent.
const maxRuns = 500

// ExperimentName is the MLflow experiment a project's runs are logged to.
func ExperimentName(projectSlug string) string { return "openscale/" + projectSlug }

// Run is one training run, flattened from MLflow's key/value lists.
type Run struct {
	ID        string             `json:"id"`
	Name      string             `json:"name"`
	Status    string             `json:"status"`
	StartedAt *time.Time         `json:"startedAt,omitempty"`
	EndedAt   *time.Time         `json:"endedAt,omitempty"`
	Metrics   map[string]float64 `json:"metrics"`
	Params    map[string]string  `json:"params"`
	// ModelID is the model the run logged (MLflow 3's logged model), if any.
	ModelID string `json:"modelId,omitempty"`
}

// Client talks to one MLflow tracking server.
type Client struct {
	baseURL string
	http    *http.Client
}

func NewClient(baseURL string) *Client {
	return &Client{baseURL: strings.TrimRight(baseURL, "/"), http: &http.Client{Timeout: 15 * time.Second}}
}

// ProjectRuns lists the project's active runs, newest first. A project
// that never trained anything has no experiment yet: that's no runs.
func (c *Client) ProjectRuns(ctx context.Context, projectSlug string) ([]Run, error) {
	expID, err := c.experimentID(ctx, projectSlug)
	if errors.Is(err, ErrNotFound) {
		return []Run{}, nil
	}
	if err != nil {
		return nil, err
	}
	var out struct {
		Runs []apiRun `json:"runs"`
	}
	body := map[string]any{
		"experiment_ids": []string{expID},
		"max_results":    maxRuns,
		"order_by":       []string{"attributes.start_time DESC"},
		"run_view_type":  "ACTIVE_ONLY",
	}
	if err := c.call(ctx, http.MethodPost, "/api/2.0/mlflow/runs/search", body, &out); err != nil {
		return nil, err
	}
	runs := make([]Run, 0, len(out.Runs))
	for _, r := range out.Runs {
		runs = append(runs, r.toRun())
	}
	return runs, nil
}

// ProjectRun returns one run, but only if it belongs to the project's
// experiment: a run id from another project is ErrNotFound.
func (c *Client) ProjectRun(ctx context.Context, projectSlug, runID string) (Run, error) {
	expID, err := c.experimentID(ctx, projectSlug)
	if err != nil {
		return Run{}, err
	}
	var out struct {
		Run apiRun `json:"run"`
	}
	if err := c.call(ctx, http.MethodGet, "/api/2.0/mlflow/runs/get?run_id="+url.QueryEscape(runID), nil, &out); err != nil {
		return Run{}, err
	}
	if out.Run.Info.ExperimentID != expID || out.Run.Info.LifecycleStage == "deleted" {
		return Run{}, ErrNotFound
	}
	return out.Run.toRun(), nil
}

func (c *Client) experimentID(ctx context.Context, projectSlug string) (string, error) {
	var out struct {
		Experiment struct {
			ID             string `json:"experiment_id"`
			LifecycleStage string `json:"lifecycle_stage"`
		} `json:"experiment"`
	}
	path := "/api/2.0/mlflow/experiments/get-by-name?experiment_name=" + url.QueryEscape(ExperimentName(projectSlug))
	if err := c.call(ctx, http.MethodGet, path, nil, &out); err != nil {
		return "", err
	}
	if out.Experiment.LifecycleStage == "deleted" {
		return "", ErrNotFound
	}
	return out.Experiment.ID, nil
}

// call sends one request. MLflow answers a missing resource with 404 (or
// 400 and RESOURCE_DOES_NOT_EXIST for a malformed run id); both are
// ErrNotFound. Anything else that isn't 200 is ErrUnavailable.
func (c *Client) call(ctx context.Context, method, path string, body, out any) error {
	var rd io.Reader
	if body != nil {
		raw, err := json.Marshal(body)
		if err != nil {
			return err
		}
		rd = bytes.NewReader(raw)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.baseURL+path, rd)
	if err != nil {
		return err
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	// MLflow 3's DNS-rebinding guard only accepts a local Host header (the
	// Vite proxy and the gateway send the same).
	req.Host = "localhost:5000"
	resp, err := c.http.Do(req)
	if err != nil {
		return fmt.Errorf("%w: %v", ErrUnavailable, err)
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 32<<20))
	if resp.StatusCode != http.StatusOK {
		var e struct {
			Code string `json:"error_code"`
		}
		_ = json.Unmarshal(raw, &e)
		if resp.StatusCode == http.StatusNotFound || e.Code == "RESOURCE_DOES_NOT_EXIST" {
			return ErrNotFound
		}
		return fmt.Errorf("%w: %s %s: status %d", ErrUnavailable, method, strings.SplitN(path, "?", 2)[0], resp.StatusCode)
	}
	if err := json.Unmarshal(raw, out); err != nil {
		return fmt.Errorf("%w: decode %s: %v", ErrUnavailable, path, err)
	}
	return nil
}

// apiRun is MLflow's run as its REST API returns it.
type apiRun struct {
	Info struct {
		RunID          string `json:"run_id"`
		ExperimentID   string `json:"experiment_id"`
		RunName        string `json:"run_name"`
		Status         string `json:"status"`
		StartTime      int64  `json:"start_time"`
		EndTime        int64  `json:"end_time"`
		LifecycleStage string `json:"lifecycle_stage"`
	} `json:"info"`
	Data struct {
		Metrics []struct {
			Key   string  `json:"key"`
			Value float64 `json:"value"`
		} `json:"metrics"`
		Params []struct {
			Key   string `json:"key"`
			Value string `json:"value"`
		} `json:"params"`
	} `json:"data"`
	Outputs struct {
		ModelOutputs []struct {
			ModelID string `json:"model_id"`
		} `json:"model_outputs"`
	} `json:"outputs"`
}

func (a apiRun) toRun() Run {
	r := Run{
		ID:      a.Info.RunID,
		Name:    a.Info.RunName,
		Status:  a.Info.Status,
		Metrics: make(map[string]float64, len(a.Data.Metrics)),
		Params:  make(map[string]string, len(a.Data.Params)),
	}
	r.StartedAt, r.EndedAt = millis(a.Info.StartTime), millis(a.Info.EndTime)
	// The search API returns each metric's latest value only.
	for _, m := range a.Data.Metrics {
		r.Metrics[m.Key] = m.Value
	}
	for _, p := range a.Data.Params {
		r.Params[p.Key] = p.Value
	}
	if len(a.Outputs.ModelOutputs) > 0 {
		r.ModelID = a.Outputs.ModelOutputs[0].ModelID
	}
	return r
}

func millis(ms int64) *time.Time {
	if ms <= 0 {
		return nil
	}
	t := time.UnixMilli(ms).UTC()
	return &t
}
