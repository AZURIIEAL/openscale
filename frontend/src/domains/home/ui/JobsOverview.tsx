import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Panel } from '@/shared/design-system/Panel';
import { Button } from '@/shared/design-system/Button';
import { useCanWrite, useCurrentProject } from '@/shared/project/useCurrentProject';
import { projectPath } from '@/shared/project/rules';
import { useRunPipeline } from '@/domains/pipelines/application/usePipelines';
import { useTriggerJob } from '@/domains/pipelines/application/useTriggerJob';
import { useHomeJobs } from '../application/useHomeJobs';
import { useNow } from '../application/useNow';
import { activity, verdict, whenLabel } from '../domain/jobs';
import type { JobCard } from '../domain/jobs';
import { JobCardView } from './JobCardView';
import { useCardMotion } from './useCardMotion';

const SHOWN = 6;

const reason = (e: Error | null) => e?.message.replace(/^\w+ \S+ failed: \d+ /, '');

/** The top of Home: how the last day went, a card per job, and what
 * happened when. `datasets` picks what a new project is told to do next. */
export function JobsOverview({ datasets }: { datasets?: number }) {
  const { slug } = useCurrentProject();
  const canWrite = useCanWrite();
  const { cards, catalog, isError, dataUpdatedAt, refetch, isFetching } = useHomeJobs();
  const running = cards?.some((c) => c.state === 'running') ?? false;
  const now = useNow(running ? 1_000 : 30_000);
  const [showAll, setShowAll] = useState(false);
  const runPipeline = useRunPipeline();
  const triggerJob = useTriggerJob();
  const [rerunKey, setRerunKey] = useState<string>();
  const grid = useCardMotion((cards ?? []).map((c) => ({ key: c.key, state: c.state })));

  if (!cards) {
    return isError ? (
      <Panel className="flex flex-col items-start gap-3">
        <h2 className="home-verdict m-0">OpenScale can’t be reached</h2>
        <p className="m-0 max-w-[65ch]">Your jobs keep running on the server. This page tries again by itself every few seconds.</p>
        <Button onClick={() => void refetch()} disabled={isFetching}>
          {isFetching ? 'Trying…' : 'Try now'}
        </Button>
      </Panel>
    ) : (
      <div aria-busy="true">
        <p className="home-verdict m-0" style={{ color: 'var(--text-muted)' }}>
          Checking your jobs…
        </p>
        <div className="home-cards mt-5" data-several="true" aria-hidden="true">
          {[0, 1].map((i) => (
            <div key={i} className="home-card" />
          ))}
        </div>
      </div>
    );
  }

  if (cards.length === 0) return <FirstSteps slug={slug} canWrite={canWrite} datasets={datasets} />;

  const { headline, detail } = verdict(cards, now);
  const shown = showAll ? cards : cards.slice(0, SHOWN);
  const hidden = cards.slice(SHOWN);
  const hiddenFailed = hidden.filter((c) => c.state === 'failed').length;
  const rows = Math.ceil(shown.length / 2);
  const events = activity(cards, Math.min(12, Math.max(3, rows * 3 - 1)));
  const mainKey = cards.find((c) => c.state === 'failed' && c.latest?.logRunId)?.key;

  const runAgain = (card: JobCard) => {
    setRerunKey(card.key);
    const params = card.latest?.params ?? {};
    if (card.job.kind === 'pipeline') runPipeline.mutate({ name: card.job.name, params: params as Record<string, string> });
    else triggerJob.mutate({ jobType: card.job.name, params });
  };
  // Jobs the catalog doesn't list (a dataset's own fetch) are run from
  // their own screen, which also updates the dataset.
  const canRunAgain = (card: JobCard) =>
    canWrite && (card.job.kind === 'pipeline' || catalog?.some((j) => j.type === card.job.name && j.listed && !j.pipelineOnly) === true);

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h2 className="home-verdict m-0" aria-live="polite">
          {headline}
        </h2>
        {detail && (
          <p className="m-0 mt-1 text-[15px]" style={{ color: 'var(--text-muted)' }}>
            {detail}
          </p>
        )}
        {isError && (
          <p role="status" className="m-0 mt-2" style={{ color: 'var(--warning)' }}>
            OpenScale can’t be reached. This is how things stood at {whenLabel(new Date(dataUpdatedAt).toISOString(), now, true)}.
          </p>
        )}
      </div>

      <div className="home-top">
        <div className="home-cards-column">
          <div ref={grid} className="home-cards" data-several={shown.length > 1}>
            {shown.map((card) => {
              const mutation = card.job.kind === 'pipeline' ? runPipeline : triggerJob;
              const mine = rerunKey === card.key;
              return (
                <JobCardView
                  key={card.key}
                  card={card}
                  slug={slug}
                  now={now}
                  isMain={card.key === mainKey}
                  onRunAgain={canRunAgain(card) ? () => runAgain(card) : undefined}
                  runAgainPending={mine && mutation.isPending}
                  runAgainError={mine ? reason(mutation.error) : undefined}
                />
              );
            })}
          </div>
          {hidden.length > 0 && (
            <Button className="mt-3.5" aria-expanded={showAll} onClick={() => setShowAll((v) => !v)}>
              {showAll ? 'Show fewer' : `Show ${hidden.length} more${hiddenFailed > 0 ? `, ${hiddenFailed} failed` : ''}`}
            </Button>
          )}
        </div>

        <Panel>
          <h2 className="os-heading m-0">Activity</h2>
          {events.length === 0 ? (
            <p className="m-0 mt-2" style={{ color: 'var(--text-muted)' }}>
              Runs show up here as they start and finish.
            </p>
          ) : (
            <ul className="home-activity mt-1">
              {events.map((e) => {
                const content = (
                  <>
                    <span className="os-tabular-nums block text-[13px]" style={{ color: 'var(--text-muted)' }}>
                      {whenLabel(e.at, now)}
                    </span>
                    <span className="home-activity-text block" style={{ overflowWrap: 'anywhere', color: e.state === 'failed' ? 'var(--danger)' : undefined }}>
                      {e.text}
                    </span>
                  </>
                );
                return (
                  <li key={e.id}>
                    {e.logRunId ? (
                      <Link to={projectPath(slug, 'pipelines')} state={{ selectedRunId: e.logRunId }}>
                        {content}
                      </Link>
                    ) : (
                      <div>{content}</div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
}

function FirstSteps({ slug, canWrite, datasets }: { slug: string; canWrite: boolean; datasets?: number }) {
  const hasData = (datasets ?? 0) > 0;
  return (
    <Panel className="flex flex-col items-start gap-3 py-7">
      <h2 className="home-verdict m-0">Nothing has run here yet</h2>
      <p className="m-0 max-w-[65ch]" style={{ color: 'var(--text-body)' }}>
        {!canWrite
          ? 'When someone loads data or runs a pipeline in this project, you will see here whether it worked.'
          : hasData
            ? 'Your data is in. Query it, or build a pipeline to refresh it on a schedule. This page will tell you whether each run worked.'
            : 'Start with a CSV or Parquet file, or a link to one. This page will tell you whether each load and pipeline run worked.'}
      </p>
      <div className="mt-1 flex flex-wrap gap-2">
        {canWrite && (
          <Link to={projectPath(slug, hasData ? 'pipelines' : 'data-catalog')} className="os-run-btn">
            {hasData ? 'Build a pipeline' : 'Add data'}
          </Link>
        )}
        {hasData && (
          <Link to={projectPath(slug, 'sql-editor')} className="os-btn">
            Open the SQL Editor
          </Link>
        )}
      </div>
    </Panel>
  );
}
