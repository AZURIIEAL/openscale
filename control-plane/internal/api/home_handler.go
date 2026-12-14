package api

import (
	"context"
	"net/http"
	"time"

	"github.com/AZURIIEAL/openscale/control-plane/internal/db"
)

// homeTrendDays is how many days of job activity Home's trend chart shows.
const homeTrendDays = 14

// HomeHandler serves the Home screen's project stats.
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
