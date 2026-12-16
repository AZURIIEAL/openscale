package api

import (
	"context"
	"fmt"
	"net/http"
	"time"

	"github.com/rs/zerolog"

	"github.com/AZURIIEAL/openscale/control-plane/internal/auth"
	"github.com/AZURIIEAL/openscale/control-plane/internal/datasets"
	"github.com/AZURIIEAL/openscale/control-plane/internal/db"
	"github.com/AZURIIEAL/openscale/control-plane/internal/demo"
	"github.com/AZURIIEAL/openscale/control-plane/internal/pipelines"
	"github.com/AZURIIEAL/openscale/control-plane/internal/samples"
)

// DemoConfig turns the install into a shared, public demo: the sign-in
// screen lists the demo accounts and their password, and nobody can change
// passwords, memberships or delete things, so one visitor can't spoil the
// demo for the next. Creating things stays allowed.
type DemoConfig struct {
	Accounts []demo.Shown `json:"accounts"`
	Password string       `json:"password"`
}

// notInDemo answers 403 on routes a shared demo must not offer.
func notInDemo(cfg AuthConfig) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if cfg.Demo != nil {
				http.Error(w, "this is turned off in the demo", http.StatusForbidden)
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}

// SeedDemo fills a fresh install from plan: accounts (all with password),
// organizations and memberships, and one project per sample, each with its
// fetches queued. It does nothing on an install that already has users,
// so it is safe to run on every start. It returns the projects it created.
func SeedDemo(ctx context.Context, d *db.DB, q jobQueue, plan demo.Plan, list []samples.Sample, password string) ([]string, error) {
	if err := plan.Validate(samples.Keys(list)); err != nil {
		return nil, err
	}
	n, err := d.CountUsers(ctx)
	if err != nil || n > 0 {
		return nil, err
	}
	hash, err := auth.HashPassword(password)
	if err != nil {
		return nil, err
	}

	userIDs := map[string]string{}
	for _, a := range plan.Accounts {
		u, err := d.CreateUser(ctx, a.Email, a.Name, hash)
		if err != nil {
			return nil, fmt.Errorf("demo: account %s: %w", a.Email, err)
		}
		userIDs[a.Email] = u.ID
	}

	var created []string
	for _, o := range plan.Orgs {
		var orgID string
		// The organization's first owner creates it; everyone else joins.
		for _, a := range plan.Accounts {
			if a.Roles[o.Key] != auth.RoleOwner {
				continue
			}
			org, err := d.CreateOrg(ctx, userIDs[a.Email], o.Name, orgSlug(o.Name))
			if err != nil {
				return nil, fmt.Errorf("demo: organization %s: %w", o.Key, err)
			}
			orgID = org.ID
			break
		}
		for _, a := range plan.Accounts {
			if role, ok := a.Roles[o.Key]; ok {
				if err := d.AddMember(ctx, orgID, userIDs[a.Email], role); err != nil {
					return nil, fmt.Errorf("demo: %s in %s: %w", a.Email, o.Key, err)
				}
			}
		}
		for _, key := range o.Samples {
			s, err := samples.Find(list, key)
			if err != nil {
				return nil, err
			}
			p, err := importBundle(ctx, d, q, orgID, s.Bundle)
			if err != nil {
				return nil, fmt.Errorf("demo: sample %s: %w", key, err)
			}
			created = append(created, p.ID)
		}
	}
	return created, nil
}

type readiness int

const (
	dataWaiting readiness = iota
	dataReady
	dataFailed
)

func (r readiness) String() string {
	return [...]string{"waiting", "ready", "failed"}[r]
}

// sourceReadiness says whether a fresh project's fetched datasets are all
// in: its pipelines can run then, and never if a fetch failed.
func sourceReadiness(list []datasets.Dataset) readiness {
	if len(list) == 0 {
		return dataWaiting
	}
	out := dataReady
	for _, ds := range list {
		switch ds.Status {
		case datasets.StatusFailed:
			return dataFailed
		case datasets.StatusReady:
		default:
			out = dataWaiting
		}
	}
	return out
}

// RunPipelinesWhenReady starts every pipeline of each project once its
// datasets have been fetched, so a seeded demo opens with its Gold tables
// and dashboards filled in. It gives up on a project whose fetch failed,
// and on all of them after limit.
func RunPipelinesWhenReady(ctx context.Context, d *db.DB, orchestrator *Orchestrator, projectIDs []string, every, limit time.Duration, logger zerolog.Logger) {
	waiting := append([]string(nil), projectIDs...)
	deadline := time.Now().Add(limit)
	t := time.NewTicker(every)
	defer t.Stop()
	for len(waiting) > 0 && time.Now().Before(deadline) {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
		var still []string
		for _, id := range waiting {
			list, err := d.ListDatasets(ctx, id)
			if err != nil {
				still = append(still, id)
				continue
			}
			switch sourceReadiness(list) {
			case dataWaiting:
				still = append(still, id)
			case dataFailed:
				logger.Warn().Str("project", id).Msg("demo: a sample dataset failed to fetch; its pipelines won't run")
			case dataReady:
				pls, err := d.ListPipelines(ctx, id)
				if err != nil {
					still = append(still, id)
					continue
				}
				for _, p := range pls {
					values := pipelines.Defaults(p.Parameters)
					if _, err := d.StartPipelineRun(ctx, p, pipelines.Substitute(p.Steps, values, time.Now()), values); err != nil {
						logger.Warn().Err(err).Str("pipeline", p.Name).Msg("demo: start pipeline")
					}
				}
				orchestrator.Wake()
			}
		}
		waiting = still
	}
}
