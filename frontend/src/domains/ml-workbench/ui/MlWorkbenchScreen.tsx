import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Clock, FlaskConical, Trophy } from 'lucide-react';
import { Badge } from '@/shared/design-system/Badge';
import { Panel } from '@/shared/design-system/Panel';
import { RunButton } from '@/shared/design-system/RunButton';
import { SegmentedToggle } from '@/shared/design-system/SegmentedToggle';
import { StatCard } from '@/shared/design-system/StatCard';
import { Well } from '@/shared/design-system/Well';
import { useCurrentProject } from '@/shared/project/useCurrentProject';
import { ActionButton } from '@/domains/datasets/ui/ActionButton';
import { useJobCatalog } from '@/domains/pipelines/application/useJobCatalog';
import { useJobRunEvents } from '@/domains/pipelines/application/useJobRunEvents';
import { useTriggerJob } from '@/domains/pipelines/application/useTriggerJob';
import { RunJobForm } from '@/domains/pipelines/ui/RunJobForm';
import { mlRunsKey, useMlRuns } from '../application/useMlRuns';
import type { MlRun } from '../domain/entities';
import { bestRun, defaultMetric, featureList, formatMetric, higherIsBetter, metricKeys, metricLabel, runDuration, runTitle } from '../domain/rules';

const headingClass = 'os-font-mono m-0 text-[11px] font-semibold uppercase tracking-[0.08em]';
const STATUS_TONE: Record<string, 'success' | 'danger' | 'info' | 'neutral'> = {
  FINISHED: 'success',
  FAILED: 'danger',
  KILLED: 'neutral',
  RUNNING: 'info',
  SCHEDULED: 'info',
};

/**
 * The ML Workbench: the project's models, trained by the `train` job and
 * kept in the tracking store (MLflow), shown with OpenScale's own
 * components. The browser reads runs through the control-plane only, so
 * a project sees its own experiment and nothing else.
 */
export function MlWorkbenchScreen() {
  const { slug, can } = useCurrentProject();
  const canWrite = can('write');
  const queryClient = useQueryClient();
  const catalog = useJobCatalog();
  const trigger = useTriggerJob();
  const [formOpen, setFormOpen] = useState(false);
  const [activeJob, setActiveJob] = useState<string | null>(null);
  const job = useJobRunEvents(activeJob);
  const training = activeJob !== null && (job.state === 'queued' || job.state === 'running' || job.state === null);
  const runs = useMlRuns(slug, training);
  const [pickedMetric, setPickedMetric] = useState<string>();
  const [pickedRun, setPickedRun] = useState<string>();

  // A finished training job: show its run right away.
  useEffect(() => {
    if (job.state && job.state !== 'queued' && job.state !== 'running') {
      void queryClient.invalidateQueries({ queryKey: mlRunsKey(slug) });
    }
  }, [job.state, queryClient, slug]);

  const list = runs.data ?? [];
  const keys = metricKeys(list);
  const metric = pickedMetric && keys.includes(pickedMetric) ? pickedMetric : defaultMetric(list);
  const best = metric ? bestRun(list, metric) : undefined;
  const selected = list.find((r) => r.id === pickedRun) ?? list[0];
  const schema = catalog.data?.find((j) => j.type === 'train')?.paramsSchema;
  const showForm = canWrite && schema && (formOpen || (runs.isSuccess && list.length === 0)) && !training;

  return (
    <div className="flex flex-col gap-5">
      <Panel className="flex flex-col gap-3 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 style={{ margin: 0, fontSize: 18, fontWeight: 700, letterSpacing: '-0.015em', color: 'var(--text-heading)' }}>Models</h3>
            <p className="text-wrap-pretty" style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--text-muted)' }}>
              Train a model on any dataset in the project, then compare runs by their test-set scores.
            </p>
          </div>
          {canWrite && schema && !training && list.length > 0 && (
            <RunButton onClick={() => setFormOpen((open) => !open)}>{formOpen ? 'Close' : 'Train a model'}</RunButton>
          )}
        </div>
        {showForm && (
          <RunJobForm
            schema={schema}
            pending={trigger.isPending}
            submitLabel="Train"
            onSubmit={(params) =>
              trigger.mutate(
                { jobType: 'train', params },
                {
                  onSuccess: (run) => {
                    setActiveJob(run.id);
                    setFormOpen(false);
                  },
                },
              )
            }
          />
        )}
        {activeJob && job.state && <TrainingStatus state={job.state} lastLine={job.logLines.at(-1)} onDismiss={() => setActiveJob(null)} />}
        {trigger.error && (
          <p className="m-0 text-[12px]" style={{ color: 'var(--danger)' }}>
            {trigger.error.message.replace(/^\w+ \S+ failed: \d+ /, '')}
          </p>
        )}
      </Panel>

      {runs.isError ? (
        <Panel className="p-5 text-[13px]" style={{ color: 'var(--danger)' }}>
          The model tracking service isn’t reachable right now. Check the openscale-mlflow container on Infrastructure.
        </Panel>
      ) : runs.isLoading ? (
        <div className="text-sm" style={{ color: 'var(--text-muted)' }}>
          Loading runs…
        </div>
      ) : list.length === 0 ? (
        <Panel className="flex flex-col gap-1 p-6">
          <span className="text-sm font-medium" style={{ color: 'var(--text-heading)' }}>
            No models yet
          </span>
          <span className="text-[13px]" style={{ color: 'var(--text-muted)' }}>
            {canWrite
              ? 'Pick a dataset and the column to predict above. Training also runs as a pipeline step, so a schedule can retrain it.'
              : 'An editor can train one here, or as a step in a pipeline.'}
          </span>
        </Panel>
      ) : (
        <>
          <div className="grid gap-5" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
            <StatCard label="Training runs" value={String(list.length)} icon={FlaskConical} />
            <StatCard
              label={metric ? `Best ${metricLabel(metric)}` : 'Best run'}
              value={best && metric ? formatMetric(best.metrics[metric]) : '—'}
              icon={Trophy}
              tone="brand"
            />
            <StatCard label="Last trained" value={list[0].startedAt ? shortDate(list[0].startedAt) : '—'} icon={Clock} />
          </div>

          <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <Panel className="flex min-w-0 flex-col gap-3 p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className={headingClass} style={{ color: 'var(--text-subtle)' }}>
                  Runs
                </h3>
                {keys.length > 1 && metric && (
                  <SegmentedToggle items={keys.slice(0, 5).map((k) => ({ value: k, label: metricLabel(k) }))} value={metric} onChange={setPickedMetric} />
                )}
              </div>
              <RunList runs={list} metric={metric} best={best} selected={selected} onSelect={setPickedRun} />
            </Panel>
            {selected && <RunDetail run={selected} isBest={selected.id === best?.id} />}
          </div>
        </>
      )}
    </div>
  );
}

function TrainingStatus({ state, lastLine, onDismiss }: { state: string; lastLine?: string; onDismiss: () => void }) {
  const done = state !== 'queued' && state !== 'running';
  const failed = state === 'failed' || state === 'cancelled';
  return (
    <Well className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5">
      <div className="flex min-w-0 items-center gap-2.5">
        <Badge tone={failed ? 'danger' : done ? 'success' : 'info'} dot>
          {state === 'queued' ? 'Queued' : state === 'running' ? 'Training' : failed ? 'Failed' : 'Trained'}
        </Badge>
        {lastLine && (
          <span className="os-font-mono truncate text-[12px]" style={{ color: 'var(--text-muted)' }}>
            {lastLine}
          </span>
        )}
      </div>
      {done && <ActionButton onClick={onDismiss}>Dismiss</ActionButton>}
    </Well>
  );
}

function RunList({
  runs,
  metric,
  best,
  selected,
  onSelect,
}: {
  runs: MlRun[];
  metric?: string;
  best?: MlRun;
  selected?: MlRun;
  onSelect: (id: string) => void;
}) {
  const values = metric ? runs.map((r) => r.metrics[metric]).filter((v): v is number => v !== undefined) : [];
  const max = Math.max(...values.map(Math.abs), Number.EPSILON);
  return (
    <div className="flex flex-col gap-1.5" role="listbox" aria-label="Training runs">
      {runs.map((r) => {
        const value = metric ? r.metrics[metric] : undefined;
        const active = r.id === selected?.id;
        return (
          <button
            key={r.id}
            type="button"
            role="option"
            aria-selected={active}
            onClick={() => onSelect(r.id)}
            style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', textAlign: 'left' }}
          >
            <Well className="flex items-center gap-4 px-3 py-2.5" style={active ? { outline: '1.5px solid var(--brand)' } : undefined}>
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="flex items-center gap-2 truncate text-[13px] font-semibold" style={{ color: 'var(--text-body)' }}>
                  {runTitle(r)}
                  {r.id === best?.id && <Badge tone="brand">best</Badge>}
                  {r.status !== 'FINISHED' && <Badge tone={STATUS_TONE[r.status] ?? 'neutral'}>{r.status.toLowerCase()}</Badge>}
                </span>
                <span className="os-font-mono truncate text-[11px]" style={{ color: 'var(--text-subtle)' }}>
                  {[r.params.task, r.startedAt && shortDate(r.startedAt)].filter(Boolean).join(' · ')}
                </span>
              </div>
              {metric && (
                <div className="flex w-40 flex-shrink-0 items-center gap-2">
                  <div className="relative h-1.5 flex-1 overflow-hidden rounded-full" style={{ background: 'var(--shadow-lo, var(--surface-sunken))' }}>
                    {value !== undefined && (
                      <div
                        className="absolute inset-y-0 left-0 rounded-full"
                        style={{ width: `${(Math.abs(value) / max) * 100}%`, background: r.id === best?.id ? 'var(--brand)' : 'var(--text-subtle)' }}
                      />
                    )}
                  </div>
                  <span className="os-font-mono os-tabular-nums w-14 text-right text-[12px]" style={{ color: 'var(--text-body)' }}>
                    {value !== undefined ? formatMetric(value) : '—'}
                  </span>
                </div>
              )}
            </Well>
          </button>
        );
      })}
      {metric && (
        <span className="text-[11.5px]" style={{ color: 'var(--text-subtle)' }}>
          {metricLabel(metric)}: {higherIsBetter(metric) ? 'higher is better' : 'lower is better'}.
        </span>
      )}
    </div>
  );
}

function RunDetail({ run, isBest }: { run: MlRun; isBest: boolean }) {
  const features = featureList(run);
  const facts: [string, string | undefined][] = [
    ['Dataset', run.params.dataset],
    ['Target', run.params.target],
    ['Task', run.params.task],
    ['Rows', run.params.rows && Number(run.params.rows).toLocaleString()],
    ['Took', runDuration(run)],
  ];
  return (
    <Panel className="flex min-w-0 flex-col gap-4 p-5">
      <div className="flex flex-col gap-1">
        <span className="flex items-center gap-2 text-base font-semibold" style={{ color: 'var(--text-heading)' }}>
          {runTitle(run)}
          {isBest && <Badge tone="brand">best</Badge>}
        </span>
        <span className="os-font-mono text-[11px]" style={{ color: 'var(--text-subtle)' }}>
          {run.name} · {run.startedAt ? new Date(run.startedAt).toLocaleString() : 'not started'}
        </span>
      </div>

      <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))' }}>
        {metricKeys([run]).map((k) => (
          <Well key={k} className="flex flex-col gap-1 px-3 py-2.5">
            <span className="os-font-mono text-[10.5px] uppercase tracking-[0.06em]" style={{ color: 'var(--text-subtle)' }}>
              {metricLabel(k)}
            </span>
            <span className="os-tabular-nums text-xl font-bold" style={{ color: 'var(--text-heading)' }}>
              {formatMetric(run.metrics[k])}
            </span>
          </Well>
        ))}
      </div>

      <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[13px]">
        {facts
          .filter(([, v]) => v)
          .map(([label, v]) => (
            <div key={label} className="contents">
              <dt style={{ color: 'var(--text-muted)' }}>{label}</dt>
              <dd className="os-font-mono m-0" style={{ color: 'var(--text-body)' }}>
                {v}
              </dd>
            </div>
          ))}
      </dl>

      {features.length > 0 && (
        <div className="flex flex-col gap-2">
          <h4 className={headingClass} style={{ color: 'var(--text-subtle)' }}>
            Features
          </h4>
          <div className="flex flex-wrap gap-1.5">
            {features.map((f) => (
              <Badge key={f}>{f}</Badge>
            ))}
          </div>
        </div>
      )}

      {run.modelId && (
        <span className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
          Model saved as <span className="os-font-mono">{run.modelId}</span>
        </span>
      )}
    </Panel>
  );
}

function shortDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
