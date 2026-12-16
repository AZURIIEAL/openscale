package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/rs/zerolog"

	"github.com/AZURIIEAL/openscale/control-plane/internal/db"
	"github.com/AZURIIEAL/openscale/control-plane/internal/jobs"
	"github.com/AZURIIEAL/openscale/control-plane/internal/pipelines"
	"github.com/AZURIIEAL/openscale/control-plane/internal/schedule"
)

// reconcileEvery is how often the orchestrator looks at running pipeline
// runs; it is also how long a finished step waits before the next starts.
const reconcileEvery = 2 * time.Second

// Orchestrator runs pipelines. It keeps no state of its own: every pass
// reads the running pipeline runs and their step jobs from Postgres and
// moves each one forward (queue the step, advance, finish), so a restart
// carries on where the last process stopped.
//
// shortcut: assumes one control-plane process; the unique (pipeline_run_id,
// step_index) index stops double-queuing, but two orchestrators would still
// race on advance/finish. Take a Postgres advisory lock per pass if the
// control-plane is ever scaled out.
type Orchestrator struct {
	db         *db.DB
	dispatcher *Dispatcher
	log        zerolog.Logger
	wake       chan struct{}
}

func NewOrchestrator(database *db.DB, dispatcher *Dispatcher, logger zerolog.Logger) *Orchestrator {
	return &Orchestrator{db: database, dispatcher: dispatcher, log: logger, wake: make(chan struct{}, 1)}
}

// Wake asks for a pass now (a run just started) instead of on the next tick.
func (o *Orchestrator) Wake() {
	select {
	case o.wake <- struct{}{}:
	default:
	}
}

// Run reconciles until ctx is cancelled.
func (o *Orchestrator) Run(ctx context.Context) {
	ticker := time.NewTicker(reconcileEvery)
	defer ticker.Stop()
	for {
		o.runDueSchedules(ctx, time.Now())
		o.reconcile(ctx)
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		case <-o.wake:
		}
	}
}

func (o *Orchestrator) reconcile(ctx context.Context) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	runs, err := o.db.RunningPipelineRuns(ctx)
	if err != nil {
		o.log.Error().Err(err).Msg("orchestrator: list running pipeline runs")
		return
	}
	for _, r := range runs {
		if err := o.step(ctx, r); err != nil {
			o.log.Error().Err(err).Str("pipelineRun", r.ID).Msg("orchestrator: advance pipeline run")
		}
	}
}

// step moves one run forward: queue every step whose dependencies are
// done, record progress, and finish the run once nothing is left to do.
func (o *Orchestrator) step(ctx context.Context, r pipelines.Run) error {
	statuses := make(map[int]jobs.Status, len(r.Jobs))
	for _, j := range r.Jobs {
		statuses[j.StepIndex] = j.Status
	}
	plan := pipelines.PlanRun(r.Steps, statuses)
	if plan.Completed != r.CurrentStep {
		if err := o.db.SetPipelineRunProgress(ctx, r.ID, plan.Completed); err != nil {
			return err
		}
	}
	if plan.Done {
		var msg *string
		if plan.Status != jobs.StatusSucceeded {
			m := fmt.Sprintf("step %d (%s) %s", plan.FailedStep+1, r.Steps[plan.FailedStep].JobType, plan.Status)
			msg = &m
		}
		_, err := o.db.FinishPipelineRun(ctx, r.ID, plan.Status, msg)
		return err
	}
	for _, i := range plan.Dispatch {
		stopped, err := o.dispatch(ctx, r, i)
		if err != nil || stopped {
			return err
		}
	}
	return nil
}

// dispatch queues step i's job. The catalog is checked again because it
// may have changed since the run started; a step that no longer validates
// fails the run (stopped) instead of being retried forever.
func (o *Orchestrator) dispatch(ctx context.Context, r pipelines.Run, i int) (stopped bool, err error) {
	s := r.Steps[i]
	project, err := o.db.GetProject(ctx, r.ProjectID)
	if err != nil {
		return false, err
	}
	def, err := lookupJob(ctx, o.db, o.dispatcher.code != nil, s.JobType)
	if err == nil {
		err = def.CheckAvailable(project.HasFeature)
	}
	if err == nil {
		err = def.ValidateParams(s.Params)
	}
	if errors.Is(err, db.ErrNotFound) || errors.Is(err, jobs.ErrUnavailable) || errors.Is(err, jobs.ErrInvalidParams) {
		msg := fmt.Sprintf("step %d (%s) can't run: %v", i+1, s.JobType, err)
		_, err = o.db.FinishPipelineRun(ctx, r.ID, jobs.StatusFailed, &msg)
		return true, err
	}
	if err != nil {
		return false, err
	}
	params, err := json.Marshal(s.Params)
	if err != nil {
		return false, err
	}
	_, _, err = o.dispatcher.DispatchStep(ctx, r.ID, i, s.JobType, params, r.Params)
	return false, err
}

// runDueSchedules starts a run of every scheduled pipeline that is due at
// now and moves its next run on. A pipeline whose previous run is still
// going is skipped this time rather than stacked. It returns how many
// runs it started.
func (o *Orchestrator) runDueSchedules(ctx context.Context, now time.Time) int {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	due, err := o.db.ClaimDuePipelines(ctx, now, func(p pipelines.Pipeline) *time.Time {
		s, err := schedule.Parse(p.Schedule)
		if err != nil {
			o.log.Warn().Err(err).Str("pipeline", p.Name).Msg("scheduler: bad schedule; unscheduling")
			return nil
		}
		next := s.Next(now)
		return &next
	})
	if err != nil {
		o.log.Error().Err(err).Msg("scheduler: claim due pipelines")
		return 0
	}
	started := 0
	for _, p := range due {
		busy, err := o.db.HasRunningRun(ctx, p.ID)
		if err != nil {
			o.log.Error().Err(err).Str("pipeline", p.Name).Msg("scheduler: check running")
			continue
		}
		if busy {
			o.log.Info().Str("pipeline", p.Name).Msg("scheduler: previous run still going; skipping this one")
			continue
		}
		values := pipelines.Defaults(p.Parameters)
		if _, err := o.db.StartPipelineRun(ctx, p, pipelines.Substitute(p.Steps, values, now), values); err != nil {
			o.log.Error().Err(err).Str("pipeline", p.Name).Msg("scheduler: start run")
			continue
		}
		o.log.Info().Str("pipeline", p.Name).Str("project", p.ProjectID).Msg("scheduler: started scheduled run")
		started++
	}
	return started
}
