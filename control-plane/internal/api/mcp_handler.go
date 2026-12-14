package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"

	"github.com/go-chi/chi/v5"

	"github.com/AZURIIEAL/openscale/control-plane/internal/mcp"
)

// MCP gives an AI assistant read-only access to OpenScale at /api/mcp. It
// acts as the person whose API token it carries: every tool is a request
// to this same API with the caller's own credentials, so it sees exactly
// what they see and nothing more -- no second set of permission rules to
// drift. A project admin can shut a project out with aiSettings.access =
// "none". Nothing here writes: proposing changes is a later step.

// mcpRowLimit caps the rows run_query hands to the model.
const mcpRowLimit = 200

// mcpTextLimit caps one tool result, so a wide table can't flood the context.
const mcpTextLimit = 200_000

type mcpCtxKey struct{}

// newMCPHandler serves MCP over api, the router it is mounted in.
func newMCPHandler(api func() http.Handler) http.Handler {
	t := mcpTools{api: api}
	server := &mcp.Server{
		Name:    "openscale",
		Version: "1",
		Instructions: "OpenScale is a data platform: organizations hold projects, projects hold datasets " +
			"(tables in a data lake), saved queries, dashboards and pipelines. Start with list_projects, " +
			"then project_overview or list_datasets. run_query runs one read-only DuckDB SQL statement " +
			"where each ready dataset is a table named after it. You act as the signed-in user and can only read.",
		Tools: t.tools(),
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// The tools replay the caller's credentials on their own requests.
		creds := http.Header{}
		for _, h := range []string{"Authorization", "Cookie", "Origin"} {
			if v := r.Header.Get(h); v != "" {
				creds.Set(h, v)
			}
		}
		server.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), mcpCtxKey{}, creds)))
	})
}

type mcpTools struct {
	api func() http.Handler
}

var errNotFound = errors.New("not found (or you have no access to it)")

// call makes one request to the API as the MCP caller and decodes a 2xx
// JSON answer into out.
func (t mcpTools) call(ctx context.Context, method, path string, body any, out any) error {
	var rd *bytes.Reader
	if body != nil {
		raw, _ := json.Marshal(body)
		rd = bytes.NewReader(raw)
	} else {
		rd = bytes.NewReader(nil)
	}
	// A fresh request: no routing state or identity carried over from the
	// MCP request itself; the replayed credentials decide who it is.
	sub := context.WithValue(ctx, chi.RouteCtxKey, (*chi.Context)(nil))
	sub = context.WithValue(sub, identityCtxKey{}, nil)
	sub = context.WithValue(sub, roleCtxKey{}, nil)
	req, err := http.NewRequestWithContext(sub, method, path, rd)
	if err != nil {
		return err
	}
	if creds, ok := ctx.Value(mcpCtxKey{}).(http.Header); ok {
		for k, v := range creds {
			req.Header[k] = v
		}
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	rec := httptest.NewRecorder()
	t.api().ServeHTTP(rec, req)
	switch {
	case rec.Code == http.StatusNotFound:
		return errNotFound
	case rec.Code >= 300:
		return fmt.Errorf("%s %s: %d %s", method, path, rec.Code, strings.TrimSpace(rec.Body.String()))
	}
	if out == nil {
		return nil
	}
	return json.Unmarshal(rec.Body.Bytes(), out)
}

// project checks the caller may read the project and that AI access is on,
// and returns the path prefix for its routes.
func (t mcpTools) project(ctx context.Context, slug string) (string, error) {
	if slug == "" {
		return "", errors.New(`"project" is required: a slug from list_projects`)
	}
	base := "/api/projects/" + url.PathEscape(slug)
	var p struct {
		AISettings json.RawMessage `json:"aiSettings"`
	}
	if err := t.call(ctx, "GET", base, nil, &p); err != nil {
		return "", err
	}
	if !aiAllowed(p.AISettings) {
		return "", errNotFound
	}
	return base, nil
}

// aiAllowed is false when a project's admins turned AI access off.
func aiAllowed(settings json.RawMessage) bool {
	var s struct {
		Access string `json:"access"`
	}
	_ = json.Unmarshal(settings, &s)
	return s.Access != "none"
}

type projectArgs struct {
	Project string `json:"project"`
	Dataset string `json:"dataset"`
	SQL     string `json:"sql"`
}

func parseArgs(raw json.RawMessage) (projectArgs, error) {
	var a projectArgs
	if err := json.Unmarshal(raw, &a); err != nil {
		return a, errors.New("arguments must be an object")
	}
	return a, nil
}

var projectProp = mcp.Prop{Type: "string", Description: "The project's slug, from list_projects."}

func (t mcpTools) tools() []mcp.Tool {
	// perProject wraps a tool that needs a readable project.
	perProject := func(fn func(ctx context.Context, base string, a projectArgs) (any, error)) func(context.Context, json.RawMessage) (any, error) {
		return func(ctx context.Context, raw json.RawMessage) (any, error) {
			a, err := parseArgs(raw)
			if err != nil {
				return nil, err
			}
			base, err := t.project(ctx, a.Project)
			if err != nil {
				return nil, err
			}
			v, err := fn(ctx, base, a)
			if err != nil {
				return nil, err
			}
			return capped(v), nil
		}
	}
	get := func(suffix string) func(context.Context, string, projectArgs) (any, error) {
		return func(ctx context.Context, base string, _ projectArgs) (any, error) {
			var v json.RawMessage
			err := t.call(ctx, "GET", base+suffix, nil, &v)
			return v, err
		}
	}

	return []mcp.Tool{
		{
			Name:        "list_projects",
			Description: "The projects you can read, across your organizations: slug, name, description, organization and your role.",
			InputSchema: mcp.Object(nil),
			Call: func(ctx context.Context, _ json.RawMessage) (any, error) {
				var all []struct {
					Slug        string          `json:"slug"`
					Name        string          `json:"name"`
					Description string          `json:"description"`
					OrgName     string          `json:"orgName"`
					Role        string          `json:"role"`
					AISettings  json.RawMessage `json:"aiSettings"`
				}
				if err := t.call(ctx, "GET", "/api/projects", nil, &all); err != nil {
					return nil, err
				}
				type project struct {
					Slug         string `json:"slug"`
					Name         string `json:"name"`
					Description  string `json:"description,omitempty"`
					Organization string `json:"organization"`
					Role         string `json:"role"`
				}
				out := []project{}
				for _, p := range all {
					if aiAllowed(p.AISettings) {
						out = append(out, project{p.Slug, p.Name, p.Description, p.OrgName, p.Role})
					}
				}
				return out, nil
			},
		},
		{
			Name:        "project_overview",
			Description: "A project's totals: datasets, rows, bytes, pipelines, saved queries, and job runs per day for two weeks.",
			InputSchema: mcp.Object(map[string]mcp.Prop{"project": projectProp}, "project"),
			Call:        perProject(get("/home/stats")),
		},
		{
			Name:        "list_datasets",
			Description: "A project's datasets: name, layer (bronze/silver/gold), status, row count, size and where it came from.",
			InputSchema: mcp.Object(map[string]mcp.Prop{"project": projectProp}, "project"),
			Call: perProject(func(ctx context.Context, base string, _ projectArgs) (any, error) {
				var all []struct {
					Name      string          `json:"name"`
					Layer     string          `json:"layer"`
					Status    string          `json:"status"`
					RowCount  *int64          `json:"rowCount,omitempty"`
					SizeBytes *int64          `json:"sizeBytes,omitempty"`
					Source    json.RawMessage `json:"source"`
					Error     *string         `json:"error,omitempty"`
				}
				if err := t.call(ctx, "GET", base+"/datasets", nil, &all); err != nil {
					return nil, err
				}
				if all == nil {
					return []any{}, nil
				}
				return all, nil
			}),
		},
		{
			Name:        "describe_dataset",
			Description: "One dataset in full: columns and types, per-column profile (nulls, distinct values, min/max), quality rules and status.",
			InputSchema: mcp.Object(map[string]mcp.Prop{
				"project": projectProp,
				"dataset": {Type: "string", Description: "The dataset's name, from list_datasets."},
			}, "project", "dataset"),
			Call: perProject(func(ctx context.Context, base string, a projectArgs) (any, error) {
				if a.Dataset == "" {
					return nil, errors.New(`"dataset" is required`)
				}
				var v json.RawMessage
				err := t.call(ctx, "GET", base+"/datasets/"+url.PathEscape(a.Dataset), nil, &v)
				return v, err
			}),
		},
		{
			Name: "run_query",
			Description: fmt.Sprintf("Run one read-only SQL statement (DuckDB dialect) over a project's ready datasets; "+
				"each is a table named after the dataset. Returns columns and at most %d rows. "+
				"Aggregate in SQL rather than fetching many rows.", mcpRowLimit),
			InputSchema: mcp.Object(map[string]mcp.Prop{
				"project": projectProp,
				"sql":     {Type: "string", Description: "One SELECT (or WITH ... SELECT) statement."},
			}, "project", "sql"),
			Call: perProject(func(ctx context.Context, base string, a projectArgs) (any, error) {
				if strings.TrimSpace(a.SQL) == "" {
					return nil, errors.New(`"sql" is required`)
				}
				var res struct {
					Columns   json.RawMessage   `json:"columns"`
					Rows      []json.RawMessage `json:"rows"`
					RowCount  int               `json:"rowCount"`
					Truncated bool              `json:"truncated"`
					Error     string            `json:"error"`
				}
				if err := t.call(ctx, "POST", base+"/query", map[string]string{"sql": a.SQL}, &res); err != nil {
					return nil, err
				}
				if res.Error != "" {
					return nil, errors.New(res.Error)
				}
				if len(res.Rows) > mcpRowLimit {
					res.Rows, res.Truncated = res.Rows[:mcpRowLimit], true
				}
				return map[string]any{"columns": res.Columns, "rows": res.Rows, "rowCount": len(res.Rows), "truncated": res.Truncated}, nil
			}),
		},
		{
			Name:        "list_saved_queries",
			Description: "A project's saved queries with their SQL; those with a chart are the project's dashboard tiles.",
			InputSchema: mcp.Object(map[string]mcp.Prop{"project": projectProp}, "project"),
			Call:        perProject(get("/saved-queries")),
		},
		{
			Name:        "list_pipelines",
			Description: "A project's pipelines: their steps (job type and parameters, e.g. SQL transforms) and schedule.",
			InputSchema: mcp.Object(map[string]mcp.Prop{"project": projectProp}, "project"),
			Call:        perProject(get("/pipelines")),
		},
		{
			Name:        "recent_runs",
			Description: "A project's latest job runs (status, error, rows, metrics such as data-quality results) and pipeline runs.",
			InputSchema: mcp.Object(map[string]mcp.Prop{"project": projectProp}, "project"),
			Call: perProject(func(ctx context.Context, base string, _ projectArgs) (any, error) {
				var jobs, pipelines json.RawMessage
				if err := t.call(ctx, "GET", base+"/jobs/runs?limit=15", nil, &jobs); err != nil {
					return nil, err
				}
				if err := t.call(ctx, "GET", base+"/pipeline-runs?limit=10", nil, &pipelines); err != nil {
					return nil, err
				}
				return map[string]json.RawMessage{"jobRuns": jobs, "pipelineRuns": pipelines}, nil
			}),
		},
	}
}

// capped refuses a result too big for a model's context, with a hint.
func capped(v any) any {
	raw, err := json.Marshal(v)
	if err != nil || len(raw) <= mcpTextLimit {
		return v
	}
	return map[string]string{"error": fmt.Sprintf(
		"the result is %d bytes, over the %d limit: narrow it (select fewer columns, aggregate, add LIMIT)", len(raw), mcpTextLimit)}
}
