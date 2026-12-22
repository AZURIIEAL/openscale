package api

import (
	"context"
	"net/http"
	"time"

	"github.com/AZURIIEAL/openscale/control-plane/internal/db"
	"github.com/AZURIIEAL/openscale/control-plane/internal/schedule"
)

// homeTrendDays is how many days of job activity Home's trend chart shows.
const homeTrendDays = 14

// Home's job cards show this many past runs, and one-off jobs from this
// many days.
const (
	homeRunsPerJob = 14
	homeJobDays    = 7
)

// HomeHandler serves the Home screen's project stats and job cards.
type HomeHandler struct {
	db *db.DB
}

func NewHomeHandler(database *db.DB) *HomeHandler {
	return &HomeHandler{db: database}
}

// Stats handles GET /api/projects/{projectId}/home/stats.
func (h *HomeHandler) Stats(w http.ResponseWriter, r *http.Request) {
	project, _ := ProjectFromContext(r.Context())
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()

	stats, err := h.db.ProjectHomeStats(ctx, project.ID, homeTrendDays)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, stats)
}

// Jobs handles GET /api/projects/{projectId}/home/jobs: each pipeline and
// recent one-off job with its latest runs.
func (h *HomeHandler) Jobs(w http.ResponseWriter, r *http.Request) {
	project, _ := ProjectFromContext(r.Context())
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()

	list, err := h.db.ProjectHomeJobs(ctx, project.ID, homeRunsPerJob, homeJobDays)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	for i := range list {
		if s, err := schedule.Parse(list[i].Schedule); err == nil {
			list[i].ScheduleText = s.Describe()
		}
	}
	writeJSON(w, http.StatusOK, list)
}
