package db

import (
	"context"
	"testing"

	"github.com/AZURIIEAL/openscale/control-plane/internal/pipelines"
)

func execSQL(t *testing.T, d *DB, sql string, args ...any) {
	t.Helper()
	if _, err := d.pool.Exec(context.Background(), sql, args...); err != nil {
		t.Fatal(err)
	}
}

func TestProjectHomeJobs(t *testing.T) {
	d := newTestDB(t)
	ctx := context.Background()
	p := mustProject(t, d, "home")
	other := mustProject(t, d, "other")

	steps := []pipelines.Step{
		{ID: "clean", JobType: "validate", Params: map[string]any{}, DependsOn: []string{}},
		{ID: "roll_up", JobType: "sql_transform", Params: map[string]any{}, DependsOn: []string{"clean"}},
	}
	daily, err := d.CreatePipeline(ctx, p.ID, PipelineDef{Name: "daily", Steps: steps}, PipelineSchedule{Expr: "0 2 * * *"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := d.CreatePipeline(ctx, p.ID, PipelineDef{Name: "never_ran", Steps: steps}, PipelineSchedule{}); err != nil {
		t.Fatal(err)
	}
	if _, err := d.CreatePipeline(ctx, other.ID, PipelineDef{Name: "elsewhere", Steps: steps}, PipelineSchedule{}); err != nil {
		t.Fatal(err)
	}

	// Three runs, the newest failed in its second step.
	var last string
	for i := range 3 {
		r, err := d.StartPipelineRun(ctx, daily, steps, map[string]string{"day": "2026-12-01"})
		if err != nil {
			t.Fatal(err)
		}
		execSQL(t, d, `UPDATE control_plane.pipeline_runs SET status = 'succeeded', submitted_at = now() - make_interval(hours => $2), finished_at = now() WHERE id = $1::uuid`, r.ID, 3-i)
		last = r.ID
	}
	ok1, _, err := d.InsertStepJobRun(ctx, last, 0, "validate", []byte(`{}`))
	if err == nil && ok1.ID != "" {
		t.Fatal("a finished run should not take new step jobs")
	}
	execSQL(t, d, `UPDATE control_plane.pipeline_runs SET status = 'running', current_step = 1 WHERE id = $1::uuid`, last)
	if _, _, err := d.InsertStepJobRun(ctx, last, 0, "validate", []byte(`{}`)); err != nil {
		t.Fatal(err)
	}
	failed, _, err := d.InsertStepJobRun(ctx, last, 1, "sql_transform", []byte(`{}`))
	if err != nil {
		t.Fatal(err)
	}
	execSQL(t, d, `UPDATE control_plane.job_runs SET status = 'failed', error = 'no such column' WHERE id = $1::uuid`, failed.ID)
	execSQL(t, d, `UPDATE control_plane.pipeline_runs SET status = 'failed', error = 'step 2 failed' WHERE id = $1::uuid`, last)

	// One-off jobs: two on the same dataset are one row, another dataset is
	// its own row, and one from last month is left out.
	for _, params := range []string{`{"dataset_name":"zones"}`, `{"dataset_name":"zones"}`, `{"dataset_name":"trips"}`} {
		if _, err := d.InsertJobRun(ctx, p.ID, "dataset_fetch", []byte(params)); err != nil {
			t.Fatal(err)
		}
	}
	old, err := d.InsertJobRun(ctx, p.ID, "train", []byte(`{}`))
	if err != nil {
		t.Fatal(err)
	}
	execSQL(t, d, `UPDATE control_plane.job_runs SET submitted_at = now() - interval '30 days' WHERE id = $1::uuid`, old.ID)

	list, err := d.ProjectHomeJobs(ctx, p.ID, 2, 7)
	if err != nil {
		t.Fatal(err)
	}
	byKey := map[string]HomeJob{}
	for _, j := range list {
		byKey[j.Kind+"/"+j.Name+"/"+j.Target] = j
	}
	if len(list) != 4 {
		t.Fatalf("got %d jobs (%v), want daily, never_ran and two one-off fetches", len(list), byKey)
	}

	dj := byKey["pipeline/daily/"]
	if len(dj.Runs) != 2 {
		t.Fatalf("daily has %d runs, want the newest 2", len(dj.Runs))
	}
	r := dj.Runs[0]
	if r.ID != last || r.Status != "failed" || r.StepsDone != 1 || r.StepsTotal != 2 || r.Step != "roll_up" {
		t.Errorf("newest run = %+v", r)
	}
	if r.Error == nil || *r.Error != "no such column" {
		t.Errorf("error = %v, want the failed step's own reason", r.Error)
	}
	if r.LogRunID != failed.ID {
		t.Errorf("logRunId = %q, want the failed step's job %q", r.LogRunID, failed.ID)
	}
	if r.Params["day"] != "2026-12-01" || dj.Runs[1].Params != nil {
		t.Errorf("params belong on the newest run only: %v, %v", r.Params, dj.Runs[1].Params)
	}
	if dj.Schedule != "0 2 * * *" {
		t.Errorf("schedule = %q", dj.Schedule)
	}
	if n := byKey["pipeline/never_ran/"]; n.Runs == nil || len(n.Runs) != 0 {
		t.Errorf("never_ran runs = %v, want an empty list", n.Runs)
	}
	if z := byKey["job/dataset_fetch/zones"]; len(z.Runs) != 2 || z.Runs[0].LogRunID != z.Runs[0].ID {
		t.Errorf("zones = %+v", z)
	}
	if tr := byKey["job/dataset_fetch/trips"]; len(tr.Runs) != 1 {
		t.Errorf("trips = %+v", tr)
	}
}
