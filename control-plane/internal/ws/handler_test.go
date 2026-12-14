package ws

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/go-chi/chi/v5"

	"github.com/AZURIIEAL/openscale/control-plane/internal/jobs"
)

type fakeLookup map[string]jobs.Run

func (f fakeLookup) GetJobRun(_ context.Context, id string) (jobs.Run, error) {
	run, ok := f[id]
	if !ok {
		return jobs.Run{}, errors.New("not found")
	}
	return run, nil
}

// serve routes one request through a chi router the way the API mounts the
// handler: under a project whose id the request context already carries.
func serve(t *testing.T, h *Handler, projectID, runID string) *httptest.ResponseRecorder {
	t.Helper()
	r := chi.NewRouter()
	r.Get("/jobs/{id}", h.HandleJobWS)
	req := httptest.NewRequest(http.MethodGet, "/jobs/"+runID, nil)
	req = req.WithContext(context.WithValue(req.Context(), testProjectKey{}, projectID))
	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, req)
	return rec
}

type testProjectKey struct{}

func projectFromTestContext(r *http.Request) string {
	id, _ := r.Context().Value(testProjectKey{}).(string)
	return id
}

func TestJobSocketRefusesARunFromAnotherProject(t *testing.T) {
	lookup := fakeLookup{"run-1": {ID: "run-1", ProjectID: "project-a", Status: jobs.StatusRunning}}
	h := NewHandler(NewHub(), lookup, "http://localhost:5173", projectFromTestContext)

	if rec := serve(t, h, "project-b", "run-1"); rec.Code != http.StatusNotFound {
		t.Errorf("other project's run: status %d, want 404", rec.Code)
	}
	if rec := serve(t, h, "project-a", "missing"); rec.Code != http.StatusNotFound {
		t.Errorf("unknown run: status %d, want 404", rec.Code)
	}
}

func TestJobSocketAcceptsTheProjectsOwnRun(t *testing.T) {
	lookup := fakeLookup{"run-1": {ID: "run-1", ProjectID: "project-a", Status: jobs.StatusRunning}}
	h := NewHandler(NewHub(), lookup, "http://localhost:5173", projectFromTestContext)

	// A plain GET (no Upgrade headers) gets past the ownership check and is
	// then refused by the WebSocket handshake itself, not with a 404.
	if rec := serve(t, h, "project-a", "run-1"); rec.Code == http.StatusNotFound {
		t.Errorf("own run was refused as not found")
	}
}
