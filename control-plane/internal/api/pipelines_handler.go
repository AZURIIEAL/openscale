package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/AZURIIEAL/openscale/control-plane/internal/coderun"
	"github.com/AZURIIEAL/openscale/control-plane/internal/db"
	"github.com/AZURIIEAL/openscale/control-plane/internal/jobs"
	"github.com/AZURIIEAL/openscale/control-plane/internal/pipelines"
	"github.com/AZURIIEAL/openscale/control-plane/internal/redis"
	"github.com/AZURIIEAL/openscale/control-plane/internal/schedule"
)

// maxPipelineBody bounds a pipeline definition: MaxSteps steps, each with a
// few params (a SQL transform's query is the largest).
const maxPipelineBody = 1 << 20

// PipelinesHandler serves a project's saved pipelines and their runs. The
// Orchestrator does the running; this only records what to run.
type PipelinesHandler struct {
	db           *db.DB
	redis        *redis.Client
	orchestrator *Orchestrator
	// codeSteps: a notebook server is configured, so Python and notebook
	// steps can run.
	codeSteps bool
}

func NewPipelinesHandler(database *db.DB, redisClient *redis.Client, orchestrator *Orchestrator, codeSteps bool) *PipelinesHandler {
	return &PipelinesHandler{db: database, redis: redisClient, orchestrator: orchestrator, codeSteps: codeSteps}
}

type pipelineBody struct {
	Name        string          `json:"name"`
	Description string          `json:"description"`
	Steps       json.RawMessage `json:"steps"`
	Parameters  json.RawMessage `json:"parameters"`
	// Schedule is a cron expression (internal/schedule); "" for none.
	Schedule string `json:"schedule"`
}

// pipelineView is a pipeline as the API answers it: plus its schedule in
// words.
type pipelineView struct {
	pipelines.Pipeline
	ScheduleText string `json:"scheduleText,omitempty"`
}

func viewPipeline(p pipelines.Pipeline) pipelineView {
	v := pipelineView{Pipeline: p}
	if s, err := schedule.Parse(p.Schedule); err == nil {
		v.ScheduleText = s.Describe()
	}
	return v
}

// parseSchedule turns the body's schedule into what is stored: the next
// run counted from now.
func parseSchedule(expr string, now time.Time) (db.PipelineSchedule, error) {
	if strings.TrimSpace(expr) == "" {
		return db.PipelineSchedule{}, nil
	}
	s, err := schedule.Parse(expr)
	if err != nil {
		return db.PipelineSchedule{}, fmt.Errorf("%w: %v", pipelines.ErrInvalid, err)
	}
	next := s.Next(now)
	return db.PipelineSchedule{Expr: s.Expr(), NextRunAt: &next}, nil
}

// readPipeline decodes and validates a pipeline definition against the job
// catalog and the project's features. Steps are checked with every
// parameter at its default, so a default that makes a step invalid (say,
// an output name with a space) is refused here rather than at run time.
func (h *PipelinesHandler) readPipeline(w http.ResponseWriter, r *http.Request) (pipelineBody, db.PipelineDef, error) {
	var body pipelineBody
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxPipelineBody))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&body); err != nil {
		return body, db.PipelineDef{}, fmt.Errorf("%w: expected {\"name\", \"description\", \"steps\": [...], \"parameters\": [...]}", pipelines.ErrInvalid)
	}
	def, err := parseDefinition(body.Steps, body.Parameters)
	if err != nil {
		return body, def, err
	}
	def.Description = strings.TrimSpace(body.Description)
	if err := checkCodeStepsAllowed(r.Context(), def.Steps); err != nil {
		return body, def, err
	}
	// The saver is who the pipeline's code steps run as.
	if id, ok := identityFrom(r.Context()); ok {
		def.SavedBy = id.User.ID
	}
	return body, def, h.checkSteps(r.Context(), pipelines.Substitute(def.Steps, pipelines.Defaults(def.Parameters), time.Now()))
}

// parseDefinition reads steps and parameters and checks that every
// {{params.x}} names a declared parameter.
func parseDefinition(rawSteps, rawParams json.RawMessage) (db.PipelineDef, error) {
	steps, err := pipelines.ParseSteps(rawSteps)
	if err != nil {
		return db.PipelineDef{}, err
	}
	params, err := pipelines.ParseParameters(rawParams)
	if err != nil {
		return db.PipelineDef{}, err
	}
	if err := pipelines.CheckReferences(steps, params); err != nil {
		return db.PipelineDef{}, err
	}
	return db.PipelineDef{Steps: steps, Parameters: params}, nil
}

func (h *PipelinesHandler) checkSteps(ctx context.Context, steps []pipelines.Step) error {
	project, _ := ProjectFromContext(ctx)
	return checkSteps(ctx, h.db, h.codeSteps, steps, project.HasFeature)
}

// checkSteps checks steps against the job catalog for a project with the
// given features.
func checkSteps(ctx context.Context, database *db.DB, codeSteps bool, steps []pipelines.Step, hasFeature func(string) bool) error {
	lookup := func(jobType string) (jobs.Definition, error) {
		def, err := lookupJob(ctx, database, codeSteps, jobType)
		if errors.Is(err, db.ErrNotFound) {
			return def, fmt.Errorf("unknown job type")
		}
		return def, err
	}
	return pipelines.CheckSteps(steps, lookup, hasFeature)
}

// lookupJob finds a job type in the catalog: the control-plane's own code
// steps, then what the worker published.
func lookupJob(ctx context.Context, database *db.DB, codeSteps bool, jobType string) (jobs.Definition, error) {
	if def, ok := coderun.Lookup(jobType); ok {
		if !codeSteps {
			return def, fmt.Errorf("%w: Python and notebook steps need the notebook server, which isn't configured", jobs.ErrUnavailable)
		}
		return def, nil
	}
	return database.GetJobDefinition(ctx, jobType)
}

// errCodeStepsAdminOnly: only instance admins add code steps, because
// they run code on the notebook server (as notebooks do).
var errCodeStepsAdminOnly = errors.New("only instance admins can add Python or notebook steps: they run code on the notebook server")

// checkCodeStepsAllowed refuses code steps from anyone but an instance admin.
func checkCodeStepsAllowed(ctx context.Context, steps []pipelines.Step) error {
	for _, s := range steps {
		if coderun.IsCodeJob(s.JobType) {
			if id, ok := identityFrom(ctx); !ok || !id.User.IsInstanceAdmin {
				return errCodeStepsAdminOnly
			}
		}
	}
	return nil
}

// List handles GET /api/projects/{p}/pipelines.
func (h *PipelinesHandler) List(w http.ResponseWriter, r *http.Request) {
	project, _ := ProjectFromContext(r.Context())
	list, err := h.db.ListPipelines(r.Context(), project.ID)
	if err != nil {
		writePipelineErr(w, err)
		return
	}
	views := make([]pipelineView, len(list))
	for i, p := range list {
		views[i] = viewPipeline(p)
	}
	writeJSON(w, http.StatusOK, views)
}

// Create handles POST /api/projects/{p}/pipelines.
func (h *PipelinesHandler) Create(w http.ResponseWriter, r *http.Request) {
	project, _ := ProjectFromContext(r.Context())
	body, def, err := h.readPipeline(w, r)
	if err == nil {
		err = pipelines.ValidateName(body.Name)
	}
	var sched db.PipelineSchedule
	if err == nil {
		sched, err = parseSchedule(body.Schedule, time.Now())
	}
	if err != nil {
		writePipelineErr(w, err)
		return
	}
	def.Name = body.Name
	p, err := h.db.CreatePipeline(r.Context(), project.ID, def, sched)
	if err != nil {
		writePipelineErr(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, viewPipeline(p))
}

// Update handles PUT /api/projects/{p}/pipelines/{name}. The name in the
// body, if any, must match: renaming isn't supported.
func (h *PipelinesHandler) Update(w http.ResponseWriter, r *http.Request) {
	project, _ := ProjectFromContext(r.Context())
	name := chi.URLParam(r, "name")
	body, def, err := h.readPipeline(w, r)
	if err == nil && body.Name != "" && body.Name != name {
		err = fmt.Errorf("%w: pipelines can't be renamed", pipelines.ErrInvalid)
	}
	var sched db.PipelineSchedule
	if err == nil {
		sched, err = parseSchedule(body.Schedule, time.Now())
	}
	if err != nil {
		writePipelineErr(w, err)
		return
	}
	def.Name = name
	p, err := h.db.UpdatePipeline(r.Context(), project.ID, def, sched)
	if err != nil {
		writePipelineErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, viewPipeline(p))
}

// Delete handles DELETE /api/projects/{p}/pipelines/{name}. Runs already
// going carry on with their own copy of the steps.
func (h *PipelinesHandler) Delete(w http.ResponseWriter, r *http.Request) {
	project, _ := ProjectFromContext(r.Context())
	if err := h.db.DeletePipeline(r.Context(), project.ID, chi.URLParam(r, "name")); err != nil {
		writePipelineErr(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// Run handles POST /api/projects/{p}/pipelines/{name}/run. An optional
// {"params": {...}} sets the pipeline's parameters for this run (the rest
// keep their defaults).
func (h *PipelinesHandler) Run(w http.ResponseWriter, r *http.Request) {
	project, _ := ProjectFromContext(r.Context())
	var body struct {
		Params map[string]any `json:"params"`
	}
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxParamsBytes))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&body); err != nil && !errors.Is(err, io.EOF) {
		writePipelineErr(w, fmt.Errorf("%w: expected {\"params\": {...}} or no body", pipelines.ErrInvalid))
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()

	p, err := h.db.GetPipeline(ctx, project.ID, chi.URLParam(r, "name"))
	if err != nil {
		writePipelineErr(w, err)
		return
	}
	values, err := pipelines.ResolveValues(p.Parameters, body.Params)
	if err != nil {
		writePipelineErr(w, err)
		return
	}
	steps := pipelines.Substitute(p.Steps, values, time.Now())
	// The catalog may have changed since the pipeline was saved.
	if err := h.checkSteps(ctx, steps); err != nil {
		writePipelineErr(w, err)
		return
	}
	run, err := h.db.StartPipelineRun(ctx, p, steps, values)
	if err != nil {
		writePipelineErr(w, err)
		return
	}
	h.orchestrator.Wake()
	writeJSON(w, http.StatusAccepted, run)
}

// ListRuns handles GET /api/projects/{p}/pipeline-runs?limit=20.
func (h *PipelinesHandler) ListRuns(w http.ResponseWriter, r *http.Request) {
	project, _ := ProjectFromContext(r.Context())
	limit := 20
	if n, err := strconv.Atoi(r.URL.Query().Get("limit")); err == nil && n > 0 && n <= 100 {
		limit = n
	}
	runs, err := h.db.ListPipelineRuns(r.Context(), project.ID, limit)
	if err != nil {
		writePipelineErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, runs)
}

// GetRun handles GET /api/projects/{p}/pipeline-runs/{id}.
func (h *PipelinesHandler) GetRun(w http.ResponseWriter, r *http.Request) {
	project, _ := ProjectFromContext(r.Context())
	run, err := h.db.GetPipelineRun(r.Context(), project.ID, chi.URLParam(r, "id"))
	if err != nil {
		writePipelineErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, run)
}

// CancelRun handles POST /api/projects/{p}/pipeline-runs/{id}/cancel: the
// run stops (no further step is queued) and its current job is cancelled.
// Cancelling a finished run changes nothing and returns it as it is.
func (h *PipelinesHandler) CancelRun(w http.ResponseWriter, r *http.Request) {
	project, _ := ProjectFromContext(r.Context())
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()

	run, err := h.db.GetPipelineRun(ctx, project.ID, chi.URLParam(r, "id"))
	if err != nil {
		writePipelineErr(w, err)
		return
	}
	msg := "Cancelled by user"
	if _, err := h.db.FinishPipelineRun(ctx, run.ID, jobs.StatusCancelled, &msg); err != nil {
		writePipelineErr(w, err)
		return
	}
	cancelled, err := h.db.CancelPipelineJobs(ctx, run.ID)
	if err == nil {
		err = signalCancelled(ctx, h.redis, cancelled)
	}
	if err != nil {
		http.Error(w, "cancelled the pipeline run, but not its current job: "+err.Error(), http.StatusBadGateway)
		return
	}
	if run, err = h.db.GetPipelineRun(ctx, project.ID, run.ID); err != nil {
		writePipelineErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, run)
}

// writePipelineErr maps the pipeline domain's errors to HTTP statuses.
func writePipelineErr(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, pipelines.ErrInvalid):
		http.Error(w, err.Error(), http.StatusBadRequest)
	case errors.Is(err, errCodeStepsAdminOnly):
		http.Error(w, err.Error(), http.StatusForbidden)
	case errors.Is(err, db.ErrNotFound):
		http.Error(w, "pipeline not found", http.StatusNotFound)
	case errors.Is(err, db.ErrConflict):
		http.Error(w, "a pipeline with that name already exists in this project", http.StatusConflict)
	default:
		http.Error(w, err.Error(), http.StatusInternalServerError)
	}
}
