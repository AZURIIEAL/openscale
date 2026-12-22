package db

import (
	"context"
	"testing"

	"github.com/AZURIIEAL/openscale/control-plane/internal/datasets"
)

// A cancelled queued run is skipped by the worker, so nobody else would
// ever move the dataset it was going to load out of pending.
func TestCancellingAQueuedLoadReleasesItsDataset(t *testing.T) {
	d := newTestDB(t)
	ctx := context.Background()
	p := mustProject(t, d, "cancel")
	queued := mustDataset(t, d, p.ID, "queued")
	running := mustDataset(t, d, p.ID, "running")
	if _, err := d.InsertJobRun(ctx, p.ID, "dataset_fetch", []byte(`{"dataset_id":"`+queued.ID+`"}`)); err != nil {
		t.Fatal(err)
	}
	r, err := d.InsertJobRun(ctx, p.ID, "dataset_ingest", []byte(`{"dataset_id":"`+running.ID+`"}`))
	if err != nil {
		t.Fatal(err)
	}
	if ok, err := d.MarkJobRunning(ctx, r.ID); !ok || err != nil {
		t.Fatal(ok, err)
	}
	// Params are free JSON: a run without a usable dataset_id changes nothing.
	if _, err := d.InsertJobRun(ctx, p.ID, "validate", []byte(`{"dataset_id":"not-a-uuid"}`)); err != nil {
		t.Fatal(err)
	}
	if _, err := d.CancelActiveRuns(ctx, p.ID); err != nil {
		t.Fatal(err)
	}
	got, _ := d.GetDataset(ctx, p.ID, "queued")
	if got.Status != datasets.StatusFailed || got.Error == nil {
		t.Fatalf("queued load: %s %v", got.Status, got.Error)
	}
	// The worker is stopping this one and records the outcome itself.
	if got, _ := d.GetDataset(ctx, p.ID, "running"); got.Status != datasets.StatusPending {
		t.Fatalf("running load: %s", got.Status)
	}
}
