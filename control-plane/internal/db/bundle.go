package db

import (
	"context"
	"encoding/json"
	"fmt"
	"time"

	"github.com/AZURIIEAL/openscale/control-plane/internal/bundle"
	"github.com/AZURIIEAL/openscale/control-plane/internal/datasets"
	"github.com/AZURIIEAL/openscale/control-plane/internal/projects"
	"github.com/AZURIIEAL/openscale/control-plane/internal/schedule"
)

// ImportProject creates a project in orgID with the bundle's datasets (pending, for
// the caller to queue their fetch), pipelines and saved queries, all or nothing. A taken
// slug is ErrConflict.
func (d *DB) ImportProject(ctx context.Context, orgID string, b bundle.Bundle) (projects.Project, []datasets.Dataset, error) {
	tx, err := d.pool.Begin(ctx)
	if err != nil {
		return projects.Project{}, nil, fmt.Errorf("db: import project: %w", err)
	}
	defer tx.Rollback(ctx) //nolint:errcheck // a no-op after Commit

	p, err := scanProject(tx.QueryRow(ctx,
		`INSERT INTO control_plane.projects (org_id, slug, name, description) VALUES ($1::uuid, $2, $3, $4) RETURNING `+projectColumns,
		orgID, b.Project.Slug, b.Project.Name, b.Project.Description))
	if err != nil {
		if isUniqueViolation(err) {
			return p, nil, fmt.Errorf("db: import project: slug %q: %w", b.Project.Slug, ErrConflict)
		}
		return p, nil, fmt.Errorf("db: import project: %w", err)
	}

	created := make([]datasets.Dataset, 0, len(b.Datasets))
	for _, ds := range b.Datasets {
		source, _ := json.Marshal(datasets.Source{Kind: datasets.SourceURL, URL: ds.URL})
		rules, _ := json.Marshal(ds.Rules)
		types := []byte("{}")
		if len(ds.ColumnTypes) > 0 {
			types, _ = json.Marshal(ds.ColumnTypes)
		}
		row, err := scanDataset(tx.QueryRow(ctx,
			`INSERT INTO control_plane.datasets (project_id, name, layer, source, rules, column_types)
			 VALUES ($1::uuid, $2, $3, $4::jsonb, $5::jsonb, $6::jsonb) RETURNING `+datasetColumns,
			p.ID, ds.Name, ds.Layer, source, rules, types))
		if err != nil {
			return p, nil, fmt.Errorf("db: import dataset %s: %w", ds.Name, err)
		}
		created = append(created, row)
	}

	for _, pl := range b.Pipelines {
		steps, _ := json.Marshal(pl.Steps)
		params, _ := json.Marshal(pl.Parameters)
		if pl.Parameters == nil {
			params = []byte("[]")
		}
		// Parse already checked the schedule; its first run counts from now.
		var next *time.Time
		if s, err := schedule.Parse(pl.Schedule); err == nil {
			t := s.Next(time.Now())
			next = &t
		}
		if _, err := tx.Exec(ctx,
			`INSERT INTO control_plane.pipelines (project_id, name, description, steps, parameters, schedule, next_run_at)
			 VALUES ($1::uuid, $2, $3, $4::jsonb, $5::jsonb, NULLIF($6, ''), $7)`,
			p.ID, pl.Name, pl.Description, steps, params, pl.Schedule, next); err != nil {
			return p, nil, fmt.Errorf("db: import pipeline %s: %w", pl.Name, err)
		}
	}
	for _, q := range b.Queries {
		if _, err := saveQuery(ctx, tx, p.ID, q.Name, q.SQL, q.Chart); err != nil {
			return p, nil, err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return p, nil, fmt.Errorf("db: import project: %w", err)
	}
	return p, created, nil
}
