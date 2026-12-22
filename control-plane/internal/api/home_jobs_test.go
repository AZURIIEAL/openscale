package api

import (
	"net/http"
	"testing"
)

func TestHomeJobsOverTheAPI(t *testing.T) {
	srv, _ := catalogServer(t)
	owner, orgID := setupOwner(t, srv)
	owner.mustDo(http.StatusCreated, "POST", "/api/projects", map[string]string{"orgId": orgID, "name": "Etl"})
	steps := []map[string]any{{"jobType": "validate", "params": map[string]any{"dataset": "raw", "output": "clean"}}}
	owner.mustDo(http.StatusCreated, "POST", "/api/projects/etl/pipelines",
		map[string]any{"name": "nightly", "steps": steps, "schedule": "0 2 * * *"})
	viewer := invite(t, srv, owner, orgID, "vic@example.com", "viewer")

	type job struct {
		Kind, Name, ScheduleText string
		Runs                     []any
	}
	got := decode[[]job](t, viewer.mustDo(http.StatusOK, "GET", "/api/projects/etl/home/jobs", nil))
	if len(got) != 1 || got[0].Kind != "pipeline" || got[0].Name != "nightly" || got[0].ScheduleText != "every day at 02:00 UTC" {
		t.Fatalf("home jobs = %+v", got)
	}
	if got[0].Runs == nil {
		t.Error("runs should be an empty list, not null")
	}
}
