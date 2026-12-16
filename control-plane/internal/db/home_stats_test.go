package db

import (
	"context"
	"testing"

	"github.com/AZURIIEAL/openscale/control-plane/internal/datasets"
	"github.com/AZURIIEAL/openscale/control-plane/internal/projects"
)

func TestFreshInstallHasNoLegacyTaxiProject(t *testing.T) {
	d := newTestDB(t)
	ctx := context.Background()

	list, err := d.ListProjects(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != 0 {
		t.Fatalf("a fresh install should start with no projects, got %d (%s)", len(list), list[0].Slug)
	}
	var pipelines int
	if err := d.pool.QueryRow(ctx, `SELECT count(*) FROM control_plane.pipelines`).Scan(&pipelines); err != nil {
		t.Fatal(err)
	}
	if pipelines != 0 {
		t.Fatalf("no pipeline should be seeded, got %d", pipelines)
	}
}

func TestProjectHomeStats(t *testing.T) {
	d := newTestDB(t)
	ctx := context.Background()
	p := mustProject(t, d, "stats")
	other := mustProject(t, d, "other")

	a := mustDataset(t, d, p.ID, "orders")
	b := mustDataset(t, d, p.ID, "customers")
	mustDataset(t, d, other.ID, "elsewhere")
	if _, err := d.pool.Exec(ctx,
		`UPDATE control_plane.datasets SET status = 'ready', row_count = $2, size_bytes = $3 WHERE id = $1`,
		a.ID, 100, 2048); err != nil {
		t.Fatal(err)
	}
	if _, err := d.pool.Exec(ctx,
		`UPDATE control_plane.datasets SET status = 'ready', row_count = $2, size_bytes = $3 WHERE id = $1`,
		b.ID, 50, 1024); err != nil {
		t.Fatal(err)
	}
	if _, err := d.CreatePipeline(ctx, p.ID, PipelineDef{Name: "daily"}, PipelineSchedule{}); err != nil {
		t.Fatal(err)
	}
	if _, err := d.SaveQuery(ctx, p.ID, "top", "select 1", nil); err != nil {
		t.Fatal(err)
	}
	ok, err := d.InsertJobRun(ctx, p.ID, "validate", []byte(`{}`))
	if err != nil {
		t.Fatal(err)
	}
	bad, err := d.InsertJobRun(ctx, p.ID, "validate", []byte(`{}`))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := d.InsertJobRun(ctx, other.ID, "validate", []byte(`{}`)); err != nil {
		t.Fatal(err)
	}
	if _, err := d.pool.Exec(ctx, `UPDATE control_plane.job_runs SET status = 'succeeded' WHERE id = $1`, ok.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := d.pool.Exec(ctx, `UPDATE control_plane.job_runs SET status = 'failed' WHERE id = $1`, bad.ID); err != nil {
		t.Fatal(err)
	}

	stats, err := d.ProjectHomeStats(ctx, p.ID, 14)
	if err != nil {
		t.Fatal(err)
	}
	if stats.Datasets != 2 || stats.TotalRows != 150 || stats.StorageBytes != 3072 {
		t.Errorf("dataset totals = %d datasets, %d rows, %d bytes; want 2, 150, 3072", stats.Datasets, stats.TotalRows, stats.StorageBytes)
	}
	if stats.Pipelines != 1 || stats.SavedQueries != 1 {
		t.Errorf("pipelines=%d savedQueries=%d, want 1 and 1", stats.Pipelines, stats.SavedQueries)
	}
	if len(stats.RunsByDay) != 14 {
		t.Fatalf("RunsByDay has %d days, want 14 (gaps filled with zeros)", len(stats.RunsByDay))
	}
	today := stats.RunsByDay[13]
	if today.Runs != 2 || today.Failed != 1 {
		t.Errorf("today = %+v, want 2 runs, 1 failed (other projects' runs excluded)", today)
	}
}

func mustProject(t *testing.T, d *DB, slug string) projects.Project {
	t.Helper()
	ctx := context.Background()
	var orgID string
	if err := d.pool.QueryRow(ctx,
		`INSERT INTO control_plane.organizations (slug, name) VALUES ($1, $1) RETURNING id::text`, "org-"+slug,
	).Scan(&orgID); err != nil {
		t.Fatal(err)
	}
	p, err := d.CreateProject(ctx, orgID, projects.CreateInput{Slug: slug, Name: slug})
	if err != nil {
		t.Fatal(err)
	}
	return p
}

func mustDataset(t *testing.T, d *DB, projectID, name string) datasets.Dataset {
	t.Helper()
	ds, err := d.CreateDataset(context.Background(), projectID, name, "bronze", datasets.Source{Kind: datasets.SourceUpload, Filename: name + ".csv"})
	if err != nil {
		t.Fatal(err)
	}
	return ds
}
