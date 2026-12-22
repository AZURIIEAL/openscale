import { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { PipelineCanvas } from './PipelineCanvas';
import { RunParametersForm } from './RunParametersForm';
import { Panel } from '@/shared/design-system/Panel';
import { Button } from '@/shared/design-system/Button';
import { RunButton } from '@/shared/design-system/RunButton';
import { Spinner } from '@/shared/design-system/Spinner';
import { StatusPill } from '@/shared/design-system/StatusPill';
import { Well } from '@/shared/design-system/Well';
import { ActionButton } from '@/domains/datasets/ui/ActionButton';
import { useCancelPipelineRun, useDeletePipeline, usePipelineRuns, usePipelines, useRunPipeline } from '../application/usePipelines';
import type { JobDefinition, Pipeline, PipelineRun } from '../domain/entities';
import { canvasHeight, normalizeSteps } from '../domain/graph';
import { runTone, formatRunTime, pipelineStepState, stateLabel } from '../domain/rules';
import { PipelineEditor } from './PipelineEditor';
import { useCanWrite } from '@/shared/project/useCurrentProject';
import { useIsDemo } from '@/shared/auth/useAuth';
import { nextRunLabel } from '../domain/schedule';

interface PipelinesPanelProps {
  /** The job types this project may run (the editor's step choices). */
  jobs: JobDefinition[];
  /** Opens a job run's live log below. */
  onSelectRun: (runId: string) => void;
}

/**
 * The project's saved pipelines. Run hands the pipeline to the
 * control-plane, whose orchestrator queues each step after the previous one
 * succeeds; this panel only shows how far it got. While a run goes on, the
 * log panel follows its current step.
 */
export function PipelinesPanel({ jobs, onSelectRun }: PipelinesPanelProps) {
  const pipelines = usePipelines();
  const runs = usePipelineRuns();
  const [editing, setEditing] = useState<Pipeline | 'new' | null>(null);
  const canWrite = useCanWrite();

  const following = runs.data?.find((r) => r.status === 'running')?.jobs.at(-1)?.runId;
  useEffect(() => {
    if (following) onSelectRun(following);
  }, [following, onSelectRun]);

  const list = pipelines.data ?? [];
  return (
    <Panel>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 style={{ margin: 0, fontSize: 18, fontWeight: 700, letterSpacing: '-0.015em', color: 'var(--text-heading)' }}>Pipelines</h3>
          <p style={{ margin: '6px 0 0', fontSize: 14, color: 'var(--text-muted)' }}>
            Jobs as a graph: each step starts once the steps it waits for succeed, and the rest run side by side.
          </p>
        </div>
        {editing === null && canWrite && <RunButton onClick={() => setEditing('new')}><Plus size={15} aria-hidden /> New pipeline</RunButton>}
      </header>

      <div className="mt-4 flex flex-col gap-3">
        {editing === 'new' && <PipelineEditor jobs={jobs} onDone={() => setEditing(null)} />}
        {pipelines.isError && (
          <div className="text-sm" style={{ color: 'var(--danger)' }}>
            Failed to load pipelines. Is the control-plane running?
          </div>
        )}
        {pipelines.isSuccess && list.length === 0 && editing !== 'new' && (
          <div className="text-sm" style={{ color: 'var(--text-muted)' }}>
            No pipelines yet. Connect jobs into one to run them together with one click, by hand or on a schedule.
          </div>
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
              onEdit={() => setEditing(p)}
              onSelectRun={onSelectRun}
            />
          ),
        )}
      </div>
    </Panel>
  );
}

interface PipelineCardProps {
  pipeline: Pipeline;
  jobs: JobDefinition[];
  latest?: PipelineRun;
  onEdit: () => void;
  onSelectRun: (runId: string) => void;
}

function PipelineCard({ pipeline, jobs, latest, onEdit, onSelectRun }: PipelineCardProps) {
  const run = useRunPipeline();
  const cancel = useCancelPipelineRun();
  const remove = useDeletePipeline();
  const [prompt, setPrompt] = useState(false);
  const steps = normalizeSteps(pipeline.steps);
  const running = latest?.status === 'running';
  // Show the latest run's step states only while it matches the saved steps.
  const shown = latest && latest.steps.length === steps.length ? latest : undefined;
  const states = shown ? Object.fromEntries(steps.map((s, i) => [s.id, pipelineStepState(shown, i)])) : undefined;
  const error = run.error ?? cancel.error ?? remove.error;

  const canWrite = useCanWrite();
  const demo = useIsDemo();
  const start = (params?: Record<string, string>) => run.mutate({ name: pipeline.name, params }, { onSuccess: () => setPrompt(false) });

  return (
    <div>
      <Well className="flex flex-col gap-3 px-5 py-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1">
            <span style={{ fontSize: 15, fontWeight: 700, letterSpacing: '-0.01em' }}>{pipeline.name}</span>
            {pipeline.description && (
              <p className="text-wrap-pretty" style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--text-muted)' }}>
                {pipeline.description}
              </p>
            )}
            {pipeline.schedule && (
              <p className="os-label m-0 mt-1" style={{ color: 'var(--text-subtle)' }}>
                ⏱ {pipeline.scheduleText ?? pipeline.schedule}
                {pipeline.nextRunAt ? ` · ${nextRunLabel(pipeline.nextRunAt)}` : ''}
              </p>
            )}
          </div>
          {running ? (
            <>
              <span className="os-label flex items-center gap-2" style={{ color: 'var(--text-muted)' }}>
                <Spinner /> {latest.currentStep} of {latest.steps.length} steps done
              </span>
              {canWrite && (
                <ActionButton danger disabled={cancel.isPending} onClick={() => cancel.mutate(latest.id)}>
                  {cancel.isPending ? 'Stopping…' : 'Stop'}
                </ActionButton>
              )}
            </>
          ) : (
            <>
              {latest && (
                <span title={latest.error} className="flex items-center gap-2 text-[12px]" style={{ color: 'var(--text-muted)' }}>
                  <StatusPill status={runTone(latest.status)}>{stateLabel(latest.status)}</StatusPill>
                  {formatRunTime(latest.finishedAt ?? latest.submittedAt)}
                </span>
              )}
              {canWrite && (
              <>
              <ActionButton onClick={onEdit}>Edit</ActionButton>
              {!demo && (
              <ActionButton
                danger
                disabled={remove.isPending}
                onClick={() => {
                  if (window.confirm(`Delete pipeline "${pipeline.name}"? Its past runs stay in the history.`)) remove.mutate(pipeline.name);
                }}
              >
                Delete
              </ActionButton>
              )}
              <Button disabled={run.isPending} onClick={() => ((pipeline.parameters ?? []).length > 0 ? setPrompt((open) => !open) : start())}>
                {prompt ? 'Cancel' : 'Run'}
              </Button>
              </>
              )}
            </>
          )}
        </div>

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
        {shown?.error && shown.status !== 'running' && (
          <p className="m-0 text-[12px]" style={{ color: shown.status === 'cancelled' ? 'var(--text-muted)' : 'var(--danger)' }}>
            {shown.error}
          </p>
        )}
        {error && (
          <p className="m-0 whitespace-pre-wrap text-[12px]" style={{ color: 'var(--danger)' }}>
            {error.message.replace(/^\w+ \S+ failed: \d+ /, '')}
          </p>
        )}
      </Well>
      {prompt && !running && (
        <div className="px-5 pb-1 pt-3">
          <RunParametersForm parameters={pipeline.parameters} pending={run.isPending} onSubmit={start} />
        </div>
      )}
    </div>
  );
}
