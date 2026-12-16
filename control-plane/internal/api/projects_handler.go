package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/AZURIIEAL/openscale/control-plane/internal/auth"
	"github.com/AZURIIEAL/openscale/control-plane/internal/bundle"
	"github.com/AZURIIEAL/openscale/control-plane/internal/db"
	"github.com/AZURIIEAL/openscale/control-plane/internal/jobs"
	"github.com/AZURIIEAL/openscale/control-plane/internal/pipelines"
	"github.com/AZURIIEAL/openscale/control-plane/internal/projects"
)

// ProjectsHandler serves project CRUD plus the middleware that resolves
// `{projectId}` for every project-scoped route.
type ProjectsHandler struct {
	db         *db.DB
	dispatcher *Dispatcher
}

func NewProjectsHandler(database *db.DB, dispatcher *Dispatcher) *ProjectsHandler {
	return &ProjectsHandler{db: database, dispatcher: dispatcher}
}

// maxBundleBytes bounds a project file: definitions only, no data.
const maxBundleBytes = 4 << 20

type projectCtxKey struct{}

// ProjectFromContext returns the project the Middleware resolved for this
// request. The bool is false only on routes outside the project group.
func ProjectFromContext(ctx context.Context) (projects.Project, bool) {
	p, ok := ctx.Value(projectCtxKey{}).(projects.Project)
	return p, ok
}

// ProjectIDFromRequest is the id of the project Middleware resolved for r,
// or "" outside a project route.
func ProjectIDFromRequest(r *http.Request) string {
	p, _ := ProjectFromContext(r.Context())
	return p.ID
}

// Middleware loads the project named by the `{projectId}` URL param (an id
// or a slug), answers 404 when it does not exist or the caller is not a
// member of its organization (so outsiders can't tell it exists), and
// stores the project and the caller's role in the request context. This is
// the one place project scoping is enforced for the whole API.
func (h *ProjectsHandler) Middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
		defer cancel()

		p, err := h.db.GetProject(ctx, chi.URLParam(r, "projectId"))
		if err != nil {
			writeProjectErr(w, err)
			return
		}
		id, _ := identityFrom(r.Context())
		role, err := h.db.ProjectRole(ctx, p.ID, id.User.ID)
		if err != nil {
			writeProjectErr(w, err)
			return
		}
		r = r.WithContext(context.WithValue(r.Context(), projectCtxKey{}, p))
		next.ServeHTTP(w, withRole(r, role))
	})
}

// orgForCreate resolves the organization a new project goes into and
// checks the caller may create projects there. {"orgId"} may be omitted
// when the caller belongs to exactly one organization.
func (h *ProjectsHandler) orgForCreate(ctx context.Context, w http.ResponseWriter, r *http.Request, orgRef string) (auth.Org, bool) {
	id, _ := identityFrom(r.Context())
	if orgRef == "" {
		orgs, err := h.db.ListUserOrgs(ctx, id.User.ID)
		if err != nil {
			writeProjectErr(w, err)
			return auth.Org{}, false
		}
		if len(orgs) != 1 {
			http.Error(w, "orgId is required", http.StatusBadRequest)
			return auth.Org{}, false
		}
		orgRef = orgs[0].ID
	}
	org, err := h.db.GetOrgForUser(ctx, orgRef, id.User.ID)
	if err != nil {
		if errors.Is(err, db.ErrNotFound) {
			http.Error(w, "organization not found", http.StatusNotFound)
		} else {
			writeProjectErr(w, err)
		}
		return auth.Org{}, false
	}
	if !auth.Allowed(org.Role, auth.ActCreateProject) {
		http.Error(w, "your role doesn't allow creating projects", http.StatusForbidden)
		return auth.Org{}, false
	}
	return org, true
}

// List handles GET /api/projects: the projects of every organization the
// caller belongs to, each with the caller's role.
func (h *ProjectsHandler) List(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()

	id, _ := identityFrom(r.Context())
	list, err := h.db.ListProjectsForUser(ctx, id.User.ID)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, list)
}

// Create handles POST /api/projects: {"orgId", "name", "slug"?, ...}.
func (h *ProjectsHandler) Create(w http.ResponseWriter, r *http.Request) {
	var body struct {
		projects.CreateInput
		OrgID string `json:"orgId"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		http.Error(w, "invalid request body", http.StatusBadRequest)
		return
	}
	in, err := body.CreateInput.Normalize()
	if err != nil {
		writeProjectErr(w, err)
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()

	org, ok := h.orgForCreate(ctx, w, r, body.OrgID)
	if !ok {
		return
	}
	p, err := h.db.CreateProject(ctx, org.ID, in)
	if err != nil {
		writeProjectErr(w, err)
		return
	}
	audit(ctx, h.db, r, org.ID, "project.create", p.Slug, nil)
	writeJSON(w, http.StatusCreated, p)
}

// Get handles GET /api/projects/{projectId}. The middleware already loaded it.
func (h *ProjectsHandler) Get(w http.ResponseWriter, r *http.Request) {
	p, _ := ProjectFromContext(r.Context())
	writeJSON(w, http.StatusOK, p)
}

// Update handles PATCH /api/projects/{projectId}.
func (h *ProjectsHandler) Update(w http.ResponseWriter, r *http.Request) {
	p, _ := ProjectFromContext(r.Context())

	var in projects.UpdateInput
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		http.Error(w, "invalid request body", http.StatusBadRequest)
		return
	}
	if err := in.Validate(); err != nil {
		writeProjectErr(w, err)
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()

	updated, err := h.db.UpdateProject(ctx, p.ID, in)
	if err != nil {
		writeProjectErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, updated)
}

// Archive handles DELETE /api/projects/{projectId}. It archives rather than
// deletes: job history stays, the project just leaves the switcher.
func (h *ProjectsHandler) Archive(w http.ResponseWriter, r *http.Request) {
	p, _ := ProjectFromContext(r.Context())

	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()

	if err := h.db.ArchiveProject(ctx, p.ID); err != nil {
		writeProjectErr(w, err)
		return
	}
	audit(ctx, h.db, r, p.OrgID, "project.archive", p.Slug, nil)
	w.WriteHeader(http.StatusNoContent)
}

// Import handles POST /api/projects/import?orgId=: a project file (see
// internal/bundle) becomes a new project with its datasets and pipelines,
// and each dataset's fetch is queued. The project lands even when a fetch
// can't be queued; that dataset is marked failed with the reason.
func (h *ProjectsHandler) Import(w http.ResponseWriter, r *http.Request) {
	raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxBundleBytes))
	if err != nil {
		http.Error(w, "project file too large or unreadable", http.StatusBadRequest)
		return
	}
	b, err := bundle.Parse(raw)
	if err != nil {
		writeProjectErr(w, err)
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
	defer cancel()

	org, ok := h.orgForCreate(ctx, w, r, r.URL.Query().Get("orgId"))
	if !ok {
		return
	}

	// A new project has no features, so feature-gated jobs are refused here.
	// Imported pipelines record no saver, so their code steps wait for an
	// instance admin to save them before they run.
	for _, p := range b.Pipelines {
		if err := checkCodeStepsAllowed(ctx, p.Steps); err != nil {
			http.Error(w, fmt.Sprintf("pipeline %s: %v", p.Name, err), http.StatusForbidden)
			return
		}
		if err := checkSteps(ctx, h.db, h.dispatcher.code != nil, p.Steps, projects.Project{}.HasFeature); err != nil {
			writeProjectErr(w, fmt.Errorf("pipeline %s: %w", p.Name, err))
			return
		}
	}
	p, err := importBundle(ctx, h.db, h.dispatcher, org.ID, b)
	if err != nil {
		writeProjectErr(w, err)
		return
	}
	audit(ctx, h.db, r, org.ID, "project.import", p.Slug, nil)
	writeJSON(w, http.StatusCreated, p)
}

// Export handles GET /api/projects/{projectId}/export: the project as a
// file Import accepts.
func (h *ProjectsHandler) Export(w http.ResponseWriter, r *http.Request) {
	p, _ := ProjectFromContext(r.Context())
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()

	all, err := h.db.ListDatasets(ctx, p.ID)
	if err != nil {
		writeProjectErr(w, err)
		return
	}
	pls, err := h.db.ListPipelines(ctx, p.ID)
	if err != nil {
		writeProjectErr(w, err)
		return
	}
	qs, err := h.db.ListSavedQueries(ctx, p.ID)
	if err != nil {
		writeProjectErr(w, err)
		return
	}
	b, err := bundle.Export(p, all, pls, qs)
	if err != nil {
		writeProjectErr(w, err)
		return
	}
	out, err := json.MarshalIndent(b, "", "  ")
	if err != nil {
		writeProjectErr(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Content-Disposition", `attachment; filename="`+p.Slug+`.json"`)
	_, _ = w.Write(append(out, '\n'))
}

// writeProjectErr maps the domain/db sentinel errors to HTTP statuses.
func writeProjectErr(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, projects.ErrInvalid), errors.Is(err, bundle.ErrInvalid), errors.Is(err, pipelines.ErrInvalid):
		http.Error(w, err.Error(), http.StatusBadRequest)
	case errors.Is(err, db.ErrNotFound):
		http.Error(w, "project not found", http.StatusNotFound)
	case errors.Is(err, db.ErrConflict):
		http.Error(w, "a project with that slug already exists", http.StatusConflict)
	default:
		http.Error(w, err.Error(), http.StatusInternalServerError)
	}
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

// jobQueue is what importing needs from the Dispatcher.
type jobQueue interface {
	Dispatch(ctx context.Context, projectID, jobType string, params []byte) (jobs.Run, error)
}

// importBundle creates the project a project file describes in orgID and
// queues each dataset's fetch. The project lands even when a fetch can't
// be queued; that dataset is marked failed with the reason.
func importBundle(ctx context.Context, d *db.DB, q jobQueue, orgID string, b bundle.Bundle) (projects.Project, error) {
	p, created, err := d.ImportProject(ctx, orgID, b)
	if err != nil {
		return projects.Project{}, err
	}
	for _, ds := range created {
		params, _ := json.Marshal(map[string]any{"dataset_id": ds.ID, "dataset_name": ds.Name, "url": ds.Source.URL})
		run, err := q.Dispatch(ctx, p.ID, jobDatasetFetch, params)
		switch {
		case err != nil:
			_ = d.MarkDatasetFailed(ctx, ds.ID, "could not queue "+jobDatasetFetch+": "+err.Error())
		case run.Error != nil:
			_ = d.MarkDatasetFailed(ctx, ds.ID, *run.Error)
		}
	}
	return p, nil
}
