import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Clock, FlaskConical, Trophy } from 'lucide-react';
import { Badge } from '@/shared/design-system/Badge';
import { Empty, Loading, Notice } from '@/shared/design-system/Notice';
import { Panel } from '@/shared/design-system/Panel';
import { PanelHeader } from '@/shared/design-system/PanelHeader';
import { RunButton } from '@/shared/design-system/RunButton';
import { StatCard } from '@/shared/design-system/StatCard';
import { StatusPill } from '@/shared/design-system/StatusPill';
import { Well } from '@/shared/design-system/Well';
import { apiErrorMessage } from '@/shared/auth/rules';
import { useCurrentProject } from '@/shared/project/useCurrentProject';
import { Button } from '@/shared/design-system/Button';
import { useJobCatalog } from '@/domains/pipelines/application/useJobCatalog';
import { useJobRunEvents } from '@/domains/pipelines/application/useJobRunEvents';
import { useTriggerJob } from '@/domains/pipelines/application/useTriggerJob';
import { RunJobForm } from '@/domains/pipelines/ui/RunJobForm';
import { mlRunsKey, useMlRuns } from '../application/useMlRuns';
import type { MlRun } from '../domain/entities';
import { bestRun, defaultMetric, featureList, formatMetric, higherIsBetter, metricKeys, metricLabel, runDuration, runTitle } from '../domain/rules';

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
      <Panel className="flex flex-col gap-4 p-5">
        <PanelHeader title="Models" intro="Train a model on any dataset in the project, then compare runs by their test-set scores.">
          {canWrite && schema && !training && list.length > 0 && !formOpen && <RunButton onClick={() => setFormOpen(true)}>Train a model</RunButton>}
        </PanelHeader>
        {showForm && (
          <RunJobForm
            schema={schema}
            pending={trigger.isPending}
            submitLabel="Train"
            onCancel={list.length > 0 ? () => setFormOpen(false) : undefined}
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
        {trigger.error && <Notice>{apiErrorMessage(trigger.error)}</Notice>}
        {runs.isSuccess && list.length === 0 && (
          <Empty title="No models yet">
            {canWrite
              ? 'Pick a dataset and the column to predict above. Training also runs as a pipeline step, so a schedule can retrain it.'
              : 'An editor can train one here, or as a step in a pipeline.'}
          </Empty>
        )}
      </Panel>

      {runs.isError && <Notice>The model tracking service isn’t reachable right now. Check the openscale-mlflow container on Infrastructure.</Notice>}
      {runs.isLoading && <Loading>Loading runs</Loading>}
      {!runs.isError && list.length > 0 && (
        <>
          <div className="grid gap-5" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>
            <StatCard label={list.length === 1 ? 'Training run' : 'Training runs'} value={String(list.length)} icon={FlaskConical} />
            <StatCard
              label={metric ? `Best ${metricLabel(metric)}` : 'Best run'}
              value={best && metric ? formatMetric(best.metrics[metric]) : '—'}
              icon={Trophy}
            />
            <StatCard label="Last trained" value={list[0].startedAt ? shortDate(list[0].startedAt) : '—'} icon={Clock} />
          </div>

          <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <Panel className="flex min-w-0 flex-col gap-3 p-5">
              <PanelHeader
                title="Runs"
                intro={metric && `Compared by ${metricLabel(metric)}. ${higherIsBetter(metric) ? 'Higher' : 'Lower'} is better.`}
              >
                {keys.length > 1 && metric && (
                  <select className="os-field" aria-label="Compare runs by" value={metric} onChange={(e) => setPickedMetric(e.target.value)}>
                    {keys.map((k) => (
                      <option key={k} value={k}>
                        {metricLabel(k)}
                      </option>
                    ))}
                  </select>
                )}
              </PanelHeader>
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
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
        <StatusPill status={state === 'cancelled' ? 'idle' : failed ? 'crit' : done ? 'good' : 'live'}>
          {{ queued: 'Queued', running: 'Training', failed: 'Failed', cancelled: 'Stopped' }[state] ?? 'Trained'}
        </StatusPill>
        {lastLine && (
          <span className="os-font-mono min-w-0 text-[12px] [overflow-wrap:anywhere]" style={{ color: 'var(--text-muted)' }}>
            {lastLine}
          </span>
        )}
      </div>
      {done && (
        <Button size="sm" onClick={onDismiss}>
          Dismiss
        </Button>
      )}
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
    <ul className="os-list" aria-label="Training runs">
      {runs.map((r) => {
        const value = metric ? r.metrics[metric] : undefined;
        const isBest = r.id === best?.id;
        return (
          <li key={r.id}>
            <button type="button" className="os-list-item" aria-current={r.id === selected?.id} onClick={() => onSelect(r.id)}>
              <span className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <span className="min-w-0 flex-1 basis-48">
                  <span className="flex items-center gap-2">
                    <span className="truncate font-semibold">{runTitle(r)}</span>
                    {isBest && <Badge>Best</Badge>}
                    <RunStatus status={r.status} />
                  </span>
                  <span className="block truncate text-[12px]" style={{ color: 'var(--text-muted)' }}>
                    {[r.params.task, r.startedAt && shortDate(r.startedAt)].filter(Boolean).join(', ')}
                  </span>
                </span>
                {metric && (
                  <span className="flex w-44 flex-none items-center gap-3">
                    <span className="h-1.5 flex-1 overflow-hidden rounded-full" style={{ background: 'var(--track)' }} aria-hidden="true">
                      {value !== undefined && (
                        <span
                          className="block h-full rounded-full"
                          style={{ width: `${(Math.abs(value) / max) * 100}%`, background: isBest ? 'var(--chart-primary)' : 'var(--text-subtle)' }}
                        />
                      )}
                    </span>
                    <span className="os-tabular-nums w-14 text-right">{value !== undefined ? formatMetric(value) : '—'}</span>
                  </span>
                )}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** Nothing for a finished run: that is what the list is of. */
function RunStatus({ status }: { status: string }) {
  if (status === 'FINISHED') return null;
  if (status === 'FAILED') return <StatusPill status="crit">Failed</StatusPill>;
  if (status === 'KILLED') return <StatusPill status="idle">Stopped</StatusPill>;
  return <StatusPill status="live">{status === 'SCHEDULED' ? 'Queued' : 'Training'}</StatusPill>;
}

function RunDetail({ run, isBest }: { run: MlRun; isBest: boolean }) {
  const features = featureList(run);
  const facts: [string, string | undefined][] = [
    ['Dataset', run.params.dataset],
    ['Target', run.params.target],
    ['Task', run.params.task],
    ['Rows', run.params.rows && Number(run.params.rows).toLocaleString()],
    ['Took', runDuration(run)],
    ['Run', run.name],
    ['Model', run.modelId],
  ];
  return (
    <Panel className="flex min-w-0 flex-col gap-5 p-5">
      <PanelHeader title={runTitle(run)} intro={run.startedAt ? `${run.status === 'FINISHED' ? 'Trained' : 'Started'} ${new Date(run.startedAt).toLocaleString()}` : 'Not started'}>
        {isBest && <Badge>Best</Badge>}
        <RunStatus status={run.status} />
      </PanelHeader>

      {metricKeys([run]).length > 0 && (
        <dl className="m-0 grid gap-x-4 gap-y-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(96px, 1fr))' }}>
          {metricKeys([run]).map((k) => (
            <div key={k} className="flex flex-col-reverse">
              <dt className="os-label">{metricLabel(k)}</dt>
              <dd className="os-tabular-nums m-0 text-[20px] font-semibold" style={{ color: 'var(--text-heading)' }}>
                {formatMetric(run.metrics[k])}
              </dd>
            </div>
          ))}
        </dl>
      )}

      <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-1.5 text-[13px]">
        {facts
          .filter(([, v]) => v)
          .map(([label, v]) => (
            <div key={label} className="contents">
              <dt style={{ color: 'var(--text-muted)' }}>{label}</dt>
              <dd className="m-0 [overflow-wrap:anywhere]" style={{ color: 'var(--text-body)' }}>
                {v}
              </dd>
            </div>
          ))}
      </dl>

      {features.length > 0 && (
        <div className="flex flex-col gap-2">
          <h3 className="os-label m-0">{features.length === 1 ? 'Feature' : `${features.length} features`}</h3>
          <div className="flex flex-wrap gap-1.5">
            {features.map((f) => (
              <Badge key={f}>{f}</Badge>
            ))}
          </div>
        </div>
      )}
    </Panel>
  );
}

function shortDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
