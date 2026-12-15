package api

import (
	"context"
	"errors"
	"net/http"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/AZURIIEAL/openscale/control-plane/internal/mlflow"
)

// MLHandler serves the ML Workbench: a project's training runs, read from
// MLflow through the control-plane so the browser never reaches MLflow
// and only the project's own experiment is visible.
type MLHandler struct {
	ml *mlflow.Client
}

func NewMLHandler(ml *mlflow.Client) *MLHandler { return &MLHandler{ml: ml} }

// ListRuns handles GET /api/projects/{projectId}/ml/runs.
func (h *MLHandler) ListRuns(w http.ResponseWriter, r *http.Request) {
	p, _ := ProjectFromContext(r.Context())
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	runs, err := h.ml.ProjectRuns(ctx, p.Slug)
	if err != nil {
		writeMLErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, runs)
}

// GetRun handles GET /api/projects/{projectId}/ml/runs/{runId}.
func (h *MLHandler) GetRun(w http.ResponseWriter, r *http.Request) {
	p, _ := ProjectFromContext(r.Context())
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	run, err := h.ml.ProjectRun(ctx, p.Slug, chi.URLParam(r, "runId"))
	if err != nil {
		writeMLErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, run)
}

func writeMLErr(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, mlflow.ErrNotFound):
		http.Error(w, "run not found", http.StatusNotFound)
	case errors.Is(err, mlflow.ErrUnavailable):
		http.Error(w, "the model tracking service isn't reachable right now", http.StatusBadGateway)
	default:
		http.Error(w, err.Error(), http.StatusInternalServerError)
	}
}
