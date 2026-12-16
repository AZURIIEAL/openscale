package db

import (
	"context"
	"testing"
	"time"

	"github.com/AZURIIEAL/openscale/control-plane/internal/pipelines"
)

var oneStep = []pipelines.Step{{JobType: "validate", Params: map[string]any{"dataset": "a", "output": "b"}}}

func TestPipelineSchedules(t *testing.T) {
	d := newTestDB(t)
	ctx := context.Background()
	p := mustProject(t, d, "sched")

	next := time.Date(2026, 12, 16, 2, 0, 0, 0, time.UTC)
	nightly, err := d.CreatePipeline(ctx, p.ID, PipelineDef{Name: "nightly", Steps: oneStep}, PipelineSchedule{Expr: "0 2 * * *", NextRunAt: &next})
	if err != nil {
		t.Fatal(err)
	}
	if nightly.Schedule != "0 2 * * *" || nightly.NextRunAt == nil || !nightly.NextRunAt.Equal(next) {
		t.Fatalf("created = %+v", nightly)
	}
	manual, err := d.CreatePipeline(ctx, p.ID, PipelineDef{Name: "manual", Steps: oneStep}, PipelineSchedule{})
	if err != nil || manual.Schedule != "" || manual.NextRunAt != nil {
		t.Fatalf("unscheduled = %+v, %v", manual, err)
	}

	// Nothing is due before its time.
	due, err := d.ClaimDuePipelines(ctx, next.Add(-time.Minute), func(pipelines.Pipeline) *time.Time { t.Fatal("not due"); return nil })
	if err != nil || len(due) != 0 {
		t.Fatalf("early claim = %v, %v", due, err)
	}

	// Due: claimed once, with its next time moved on by the callback.
	after := next.Add(24 * time.Hour)
	due, err = d.ClaimDuePipelines(ctx, next.Add(time.Second), func(pipelines.Pipeline) *time.Time { return &after })
	if err != nil || len(due) != 1 || due[0].Name != "nightly" {
		t.Fatalf("claim = %v, %v", due, err)
	}
	again, _ := d.ClaimDuePipelines(ctx, next.Add(time.Second), func(pipelines.Pipeline) *time.Time { return &after })
	if len(again) != 0 {
		t.Fatalf("claimed twice: %v", again)
	}
	got, _ := d.GetPipeline(ctx, p.ID, "nightly")
	if got.NextRunAt == nil || !got.NextRunAt.Equal(after) {
		t.Errorf("next run = %v, want %v", got.NextRunAt, after)
	}

	// Removing the schedule clears the next run.
	updated, err := d.UpdatePipeline(ctx, p.ID, PipelineDef{Name: "nightly", Steps: oneStep}, PipelineSchedule{})
	if err != nil || updated.Schedule != "" || updated.NextRunAt != nil {
		t.Fatalf("unscheduled = %+v, %v", updated, err)
	}
}

func TestHasRunningRun(t *testing.T) {
	d := newTestDB(t)
	ctx := context.Background()
	p := mustProject(t, d, "busy")
	pl, err := d.CreatePipeline(ctx, p.ID, PipelineDef{Name: "etl", Steps: oneStep}, PipelineSchedule{})
	if err != nil {
		t.Fatal(err)
	}
	if busy, err := d.HasRunningRun(ctx, pl.ID); err != nil || busy {
		t.Fatalf("idle pipeline busy=%v err=%v", busy, err)
	}
	if _, err := d.StartPipelineRun(ctx, pl, pl.Steps, nil); err != nil {
		t.Fatal(err)
	}
	if busy, _ := d.HasRunningRun(ctx, pl.ID); !busy {
		t.Error("a started run should count as running")
	}
}
