import { useState } from 'react';
import { Clock, Play, Plus } from 'lucide-react';
import { PipelineCanvas } from './PipelineCanvas';
import { RunParametersForm } from './RunParametersForm';
import { Panel } from '@/shared/design-system/Panel';
import { PanelHeader } from '@/shared/design-system/PanelHeader';
import { Empty, Loading, Notice } from '@/shared/design-system/Notice';
import { apiErrorMessage } from '@/shared/auth/rules';
import { whenLabel } from '@/domains/home/domain/jobs';
import { Button } from '@/shared/design-system/Button';
import { RunButton } from '@/shared/design-system/RunButton';
import { StatusPill } from '@/shared/design-system/StatusPill';
import { useCancelPipelineRun, useDeletePipeline, usePipelineRuns, usePipelines, useRunPipeline } from '../application/usePipelines';
import type { JobDefinition, Pipeline, PipelineRun } from '../domain/entities';
import { canvasHeight, normalizeSteps } from '../domain/graph';
import { runTone, pipelineStepState, stateLabel } from '../domain/rules';
import { PipelineEditor } from './PipelineEditor';
import { useCanWrite } from '@/shared/project/useCurrentProject';
import { useIsDemo } from '@/shared/auth/useAuth';
import { nextRunLabel } from '../domain/schedule';

interface PipelinesPanelProps {
  /** The job types this project may run (the editor's step choices). */
  jobs: JobDefinition[];
  /** A pipeline run was started here; its log should show. */
  onStarted: (pipelineRunId: string) => void;
  /** Shows a run's log and brings it into view. */
  onOpenRun: (runId: string) => void;
}

/**
 * The project's saved pipelines. Run hands the pipeline to the
 * control-plane, whose orchestrator queues each step after the previous one
 * succeeds; this panel only shows how far it got.
 */
export function PipelinesPanel({ jobs, onStarted, onOpenRun }: PipelinesPanelProps) {
  const pipelines = usePipelines();
  const runs = usePipelineRuns();
  const [editing, setEditing] = useState<Pipeline | 'new' | null>(null);
  const canWrite = useCanWrite();

  const list = pipelines.data ?? [];
  const newButton = (
    <RunButton onClick={() => setEditing('new')}>
      <Plus size={16} strokeWidth={2} aria-hidden="true" /> New pipeline
    </RunButton>
  );
  return (
    <section className="flex flex-col gap-5" aria-label="Pipelines">
      {editing === 'new' ? (
        <PipelineEditor jobs={jobs} onDone={() => setEditing(null)} />
      ) : (
        <Panel>
          <PanelHeader title="Pipelines" intro="Jobs as a graph: each step starts once the steps it waits for succeed, and the rest run side by side.">
            {editing === null && canWrite && list.length > 0 && newButton}
          </PanelHeader>
          {pipelines.isLoading && (
            <div className="mt-4">
              <Loading>Loading pipelines…</Loading>
            </div>
          )}
          {pipelines.isError && (
            <div className="mt-4">
              <Notice>Couldn’t load the pipelines. Is the control-plane running?</Notice>
            </div>
          )}
          {pipelines.isSuccess && list.length === 0 && (
            <Empty title="No pipelines yet" action={canWrite && newButton}>
              Connect jobs into one to run them together with one click, by hand or on a schedule.
            </Empty>
          )}
        </Panel>
      )}
      {list.map((p) =>
        editing !== 'new' && editing?.name === p.name ? (
          <PipelineEditor key={p.id} pipeline={p} jobs={jobs} onDone={() => setEditing(null)} />
        ) : (
          <PipelineCard
            key={p.id}
            pipeline={p}
            jobs={jobs}
            latest={runs.data?.find((r) => r.pipelineName === p.name)}
            openAtFirst={list.length <= OPEN_UP_TO && window.innerWidth >= 700}
            onEdit={editing === null ? () => setEditing(p) : undefined}
            onStarted={onStarted}
            onSelectRun={onOpenRun}
          />
        ),
      )}
    </section>
  );
}

/** With more pipelines than this, or on a phone, their graphs start folded. */
const OPEN_UP_TO = 3;

interface PipelineCardProps {
  pipeline: Pipeline;
  jobs: JobDefinition[];
  latest?: PipelineRun;
  /** Show the steps to begin with; a running or failed pipeline always does. */
  openAtFirst: boolean;
  /** Absent while another pipeline is being edited. */
  onEdit?: () => void;
  onStarted: (pipelineRunId: string) => void;
  onSelectRun: (runId: string) => void;
}

function PipelineCard({ pipeline, jobs, latest, openAtFirst, onEdit, onStarted, onSelectRun }: PipelineCardProps) {
  const run = useRunPipeline();
  const cancel = useCancelPipelineRun();
  const remove = useDeletePipeline();
  const [prompt, setPrompt] = useState(false);
  const [toggled, setToggled] = useState<boolean | null>(null);
  const steps = normalizeSteps(pipeline.steps);
  const running = latest?.status === 'running';
  // Show the latest run's step states only while it matches the saved steps.
  const shown = latest && latest.steps.length === steps.length ? latest : undefined;
  const states = shown ? Object.fromEntries(steps.map((s, i) => [s.id, pipelineStepState(shown, i)])) : undefined;
  const error = run.error ?? cancel.error ?? remove.error;
  const open = toggled ?? (openAtFirst || running || latest?.status === 'failed');

  const canWrite = useCanWrite();
  const demo = useIsDemo();
  const start = (params?: Record<string, string>) => run.mutate({ name: pipeline.name, params }, {
      onSuccess: (started) => {
        setPrompt(false);
        onStarted(started.id);
      },
    });

  return (
    <Panel className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="min-w-0 flex-1 basis-64">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <h3 className="os-heading m-0" style={{ overflowWrap: 'anywhere' }}>
              {pipeline.name}
            </h3>
            {latest && (
              <span className="os-tabular-nums flex flex-wrap items-center gap-x-3 text-[13px]" style={{ color: 'var(--text-muted)' }}>
                <StatusPill status={runTone(latest.status)}>{stateLabel(latest.status)}</StatusPill>
                {running
                  ? `${latest.currentStep} of ${latest.steps.length} steps done`
                  : whenLabel(latest.finishedAt ?? latest.submittedAt, new Date())}
              </span>
            )}
          </div>
          {pipeline.description && (
            <p className="m-0 mt-1 max-w-[75ch]" style={{ color: 'var(--text-muted)' }}>
              {pipeline.description}
            </p>
          )}
          {pipeline.schedule && (
            <p className="m-0 mt-1 flex items-center gap-1.5 text-[13px]" style={{ color: 'var(--text-muted)' }}>
              <Clock size={14} strokeWidth={1.75} aria-hidden="true" className="flex-none" />
              Runs {pipeline.scheduleText ?? pipeline.schedule}
              {pipeline.nextRunAt ? `, ${nextRunLabel(pipeline.nextRunAt)}` : ''}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button aria-expanded={open} onClick={() => setToggled(!open)}>
            {open ? 'Hide steps' : `Show ${steps.length} ${steps.length === 1 ? 'step' : 'steps'}`}
          </Button>
          {canWrite &&
            (running ? (
              <Button danger disabled={cancel.isPending} onClick={() => cancel.mutate(latest.id)}>
                {cancel.isPending ? 'Stopping…' : 'Stop'}
              </Button>
            ) : (
              <>
                {!demo && (
                  <Button
                    danger
                    disabled={remove.isPending}
                    onClick={() => {
                      if (window.confirm(`Delete pipeline "${pipeline.name}"? Its past runs stay in the history.`)) remove.mutate(pipeline.name);
                    }}
                  >
                    Delete
                  </Button>
                )}
                <Button onClick={onEdit} disabled={!onEdit} title={onEdit ? undefined : 'Save or cancel the pipeline you are editing first'}>
                  Edit
                </Button>
                <Button
                  disabled={run.isPending || prompt}
                  onClick={() => ((pipeline.parameters ?? []).length > 0 ? setPrompt(true) : start())}
                >
                  <Play size={15} strokeWidth={1.75} aria-hidden="true" /> {run.isPending ? 'Starting…' : 'Run'}
                </Button>
              </>
            ))}
        </div>
      </div>

      {prompt && !running && <RunParametersForm parameters={pipeline.parameters} pending={run.isPending} onSubmit={start} onCancel={() => setPrompt(false)} />}
      {error && <Notice>{apiErrorMessage(error)}</Notice>}
      {shown?.error && !running && <Notice tone={shown.status === 'cancelled' ? 'info' : 'danger'}>{shown.error}</Notice>}

      {open && (
        <PipelineCanvas
          steps={steps}
          jobs={jobs}
          states={states}
          readOnly
          height={canvasHeight(steps, 150, 360)}
          onSelect={(id) => {
            const i = steps.findIndex((s) => s.id === id);
            const job = shown?.jobs.find((j) => j.stepIndex === i);
            if (job) onSelectRun(job.runId);
          }}
        />
      )}
    </Panel>
  );
}
