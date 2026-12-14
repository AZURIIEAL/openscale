package db

import (
	"context"
	"fmt"
	"time"
)

// HomeStats is a project's at-a-glance numbers for the Home screen: what it
// holds (datasets, rows, bytes), what it automates (pipelines, saved
// queries) and how busy it has been (job runs per day).
type HomeStats struct {
	Datasets     int        `json:"datasets"`
	TotalRows    int64      `json:"totalRows"`
	StorageBytes int64      `json:"storageBytes"`
	Pipelines    int        `json:"pipelines"`
	SavedQueries int        `json:"savedQueries"`
	RunsByDay    []DayRuns  `json:"runsByDay"`
	LastRunAt    *time.Time `json:"lastRunAt"`
}

// DayRuns counts one UTC day's job runs, by submission date.
type DayRuns struct {
	Date   string `json:"date"` // YYYY-MM-DD
	Runs   int    `json:"runs"`
	Failed int    `json:"failed"`
}

// ProjectHomeStats returns the project's stats with RunsByDay covering the
// last `days` days (today last), days without runs included as zeros.
func (d *DB) ProjectHomeStats(ctx context.Context, projectID string, days int) (HomeStats, error) {
	var s HomeStats
	err := d.pool.QueryRow(ctx, `
		SELECT
		  (SELECT count(*) FROM control_plane.datasets WHERE project_id = $1),
		  (SELECT coalesce(sum(row_count), 0) FROM control_plane.datasets WHERE project_id = $1 AND status = 'ready'),
		  (SELECT coalesce(sum(size_bytes), 0) FROM control_plane.datasets WHERE project_id = $1 AND status = 'ready'),
		  (SELECT count(*) FROM control_plane.pipelines WHERE project_id = $1),
		  (SELECT count(*) FROM control_plane.saved_queries WHERE project_id = $1),
		  (SELECT max(submitted_at) FROM control_plane.job_runs WHERE project_id = $1)`,
		projectID,
	).Scan(&s.Datasets, &s.TotalRows, &s.StorageBytes, &s.Pipelines, &s.SavedQueries, &s.LastRunAt)
	if err != nil {
		return HomeStats{}, fmt.Errorf("db: home stats: %w", err)
	}

	rows, err := d.pool.Query(ctx, `
		SELECT day::date::text, count(r.id), count(r.id) FILTER (WHERE r.status = 'failed')
		  FROM generate_series((now() AT TIME ZONE 'UTC')::date - ($2::int - 1), (now() AT TIME ZONE 'UTC')::date, interval '1 day') AS day
		  LEFT JOIN control_plane.job_runs r
		    ON r.project_id = $1 AND (r.submitted_at AT TIME ZONE 'UTC')::date = day::date
		 GROUP BY day ORDER BY day`,
		projectID, days,
	)
	if err != nil {
		return HomeStats{}, fmt.Errorf("db: runs by day: %w", err)
	}
	defer rows.Close()
	s.RunsByDay = make([]DayRuns, 0, days)
	for rows.Next() {
		var r DayRuns
		if err := rows.Scan(&r.Date, &r.Runs, &r.Failed); err != nil {
			return HomeStats{}, fmt.Errorf("db: scan runs by day: %w", err)
		}
		s.RunsByDay = append(s.RunsByDay, r)
	}
	return s, rows.Err()
}
