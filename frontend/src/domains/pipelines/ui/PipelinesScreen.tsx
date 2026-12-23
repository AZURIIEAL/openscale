import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { apiErrorMessage } from '@/shared/auth/rules';
import { Badge } from '@/shared/design-system/Badge';
import { Button } from '@/shared/design-system/Button';
import { Loading, Notice } from '@/shared/design-system/Notice';
import { Panel } from '@/shared/design-system/Panel';
import { PanelHeader } from '@/shared/design-system/PanelHeader';
import { StatusPill } from '@/shared/design-system/StatusPill';
import { hasFeature, useCurrentProject } from '@/shared/project';
import { listedJobs, stepJobs } from '../domain/rules';
import { firstLog, nextLog } from '../domain/log';
import type { PipelineRun } from '../domain/entities';
import { usePipelineRuns } from '../application/usePipelines';
import { useCancelAllRuns, useClearRuns, useJobRunsPage } from '../application/useJobRuns';
import { useJobCatalog } from '../application/useJobCatalog';
import { useTriggerJob } from '../application/useTriggerJob';
import { RunJobForm } from './RunJobForm';
import { PipelinesPanel } from './PipelinesPanel';
import { JobRunsTable } from './JobRunsTable';
import { JobRunLogPanel } from './JobRunLogPanel';
import { useIsDemo } from '@/shared/auth/useAuth';

/**
 * Every listed job in the catalog the worker publishes triggers the real
 * job queue end to end (control-plane -> Redis -> worker -> Postgres, live
 * status over WebSocket). A job with a params schema opens its generated
 * RunJobForm first; one without runs immediately on click.
 */
/** Links from Home, notifications and search land here with a job's form open
 * or a run's log showing, also when this screen is already up. */
interface PipelinesNavState {
  openJobType?: string;
  selectedRunId?: string;
}

export function PipelinesScreen() {
  const { state, key: visit } = useLocation();
  const navState = state as PipelinesNavState | null;
  const { project, can } = useCurrentProject();
  const canWrite = can('write');
  const demo = useIsDemo();
  const catalogQuery = useJobCatalog();
  const jobs = listedJobs(catalogQuery.data ?? [], (feature) => hasFeature(project, feature));
  const pipelineJobs = stepJobs(catalogQuery.data ?? [], (feature) => hasFeature(project, feature));
  const [historyPage, setHistoryPage] = useState(0);
  // Always-page-0 query for "is any job currently running" (catalog
  // spinners, reselect-on-refresh) -- independent of whichever history page
  // the user has paged to. When historyPage is 0 this is the same
  // queryKey as historyQuery below, so React Query serves both from one
  // network request.
  const { data: recentPage } = useJobRunsPage(0);
  const runs = recentPage?.runs;
  const historyQuery = useJobRunsPage(historyPage);
  const clearRuns = useClearRuns();
  const cancelAllRuns = useCancelAllRuns();
  const trigger = useTriggerJob();
  const [openJobType, setOpenJobType] = useState<string | null>(navState?.openJobType ?? null);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(navState?.selectedRunId ?? null);

  const logRef = useRef<HTMLDivElement>(null);
  // Counts requests to look at a log, so asking twice scrolls twice.
  const [jump, setJump] = useState(navState?.selectedRunId ? 1 : 0);

  // Another link followed while already here.
  useEffect(() => {
    if (navState?.openJobType) setOpenJobType(navState.openJobType);
    if (navState?.selectedRunId) {
      setSelectedRunId(navState.selectedRunId);
      setJump((n) => n + 1);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visit]);

  const openRun = useCallback((id: string) => {
    setSelectedRunId(id);
    setJump((n) => n + 1);
  }, []);
  // Waits for the pipelines above to load, or the log would move again.
  const settled = catalogQuery.isFetched && recentPage !== undefined;
  useEffect(() => {
    if (jump > 0 && settled) logRef.current?.scrollIntoView({ block: 'start' });
  }, [jump, settled]);
  const hasActiveRuns = runs?.some((run) => run.state === 'queued' || run.state === 'running') ?? false;

  // Which log shows (domain/log.ts): the one someone opened stays; with none
  // opened, whatever is running. A pipeline started here takes over as soon
  // as its first step is queued.
  const pipelineRuns = usePipelineRuns().data;
  const seen = useRef<PipelineRun[]>([]);
  const [started, setStarted] = useState<string | null>(null);
  useEffect(() => {
    const now = pipelineRuns ?? [];
    const step = started ? now.find((r) => r.id === started)?.jobs.at(-1)?.runId : undefined;
    if (step) {
      setSelectedRunId(step);
      setStarted(null);
    } else setSelectedRunId((shown) => (shown ? nextLog(shown, seen.current, now) : firstLog(now, runs ?? [])));
    return () => {
      seen.current = now;
    };
  }, [pipelineRuns, runs, started, selectedRunId]);

  return (
    <div className="flex flex-col gap-5">
      <PipelinesPanel jobs={pipelineJobs} onStarted={setStarted} onOpenRun={openRun} />

      {selectedRunId && (
        <div ref={logRef} className="scroll-mt-4">
          <JobRunLogPanel key={selectedRunId} jobId={selectedRunId} listed={[...(historyQuery.data?.runs ?? []), ...(runs ?? [])].find((r) => r.id === selectedRunId)} />
        </div>
      )}

      {historyQuery.isError ? (
        <Panel>
          <Notice>Couldn’t load the run history. Is the control-plane running?</Notice>
        </Panel>
      ) : !historyQuery.data ? (
        <Panel>
          <Loading>Loading run history…</Loading>
        </Panel>
      ) : (
        <JobRunsTable
          runs={historyQuery.data.runs}
          selectedRunId={selectedRunId}
          onSelect={openRun}
          page={historyPage}
          hasMore={historyQuery.data.hasMore}
          onPageChange={setHistoryPage}
          onClear={canWrite && !demo ? () => clearRuns.mutate(undefined, { onSuccess: () => (setHistoryPage(0), setSelectedRunId(null)) }) : undefined}
          clearing={clearRuns.isPending}
        />
      )}

      <Panel className="flex flex-col gap-2">
        <PanelHeader title="Run one job" intro="Each job can also run on its own, outside a pipeline.">
          {hasActiveRuns && canWrite && (
            <Button danger disabled={cancelAllRuns.isPending} onClick={() => cancelAllRuns.mutate()}>
              {cancelAllRuns.isPending ? 'Stopping…' : 'Stop all runs'}
            </Button>
          )}
        </PanelHeader>
        {catalogQuery.isError && <Notice>Couldn’t load the job catalog. Is the control-plane running?</Notice>}
        {catalogQuery.isLoading && <Loading>Loading jobs…</Loading>}
        {catalogQuery.isSuccess && jobs.length === 0 && (
          <p className="m-0" style={{ color: 'var(--text-muted)' }}>
            No jobs published yet. The worker publishes its job catalog when it starts.
          </p>
        )}
        {trigger.isError && <Notice>Couldn’t start the job: {apiErrorMessage(trigger.error)}</Notice>}
        <ul className="job-list">
          {jobs.map((job) => {
            const active = runs?.find((run) => run.jobType === job.type && (run.state === 'queued' || run.state === 'running'));
            const formOpen = job.paramsSchema.length > 0 && !active && openJobType === job.type;
            const start = (params: Record<string, unknown>) =>
              trigger.mutate(
                { jobType: job.type, params },
                {
                  onSuccess: (run) => {
                    setOpenJobType(null);
                    openRun(run.id);
                  },
                },
              );
            return (
              <li key={job.type} ref={formOpen && navState?.openJobType === job.type ? scrollHere : undefined}>
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                  <div className="min-w-0 flex-1 basis-60">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="m-0 text-[14px]" style={{ color: 'var(--text-heading)' }}>
                        {job.label}
                      </h3>
                      {job.stage && <Badge>{job.stage}</Badge>}
                    </div>
                    <p className="m-0 mt-1 max-w-[75ch] text-[13px]" style={{ color: 'var(--text-muted)' }}>
                      {job.description}
                    </p>
                  </div>
                  {active ? (
                    <button type="button" className="os-link" onClick={() => openRun(active.id)} title="Go to this run’s log">
                      <StatusPill status="live">{active.state === 'queued' ? 'Queued' : 'Running'}, see its log</StatusPill>
                    </button>
                  ) : (
                    canWrite &&
                    !formOpen && (
                      <Button disabled={trigger.isPending} onClick={() => (job.paramsSchema.length > 0 ? setOpenJobType(job.type) : start({}))}>
                        Run
                      </Button>
                    )
                  )}
                </div>
                {formOpen && canWrite && (
                  <div className="pt-4">
                    <RunJobForm schema={job.paramsSchema} pending={trigger.isPending} onSubmit={start} onCancel={() => setOpenJobType(null)} />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </Panel>
    </div>
  );
}

/** Brings the job a search result opened into view. */
function scrollHere(el: HTMLElement | null) {
  el?.scrollIntoView({ block: 'center' });
}
