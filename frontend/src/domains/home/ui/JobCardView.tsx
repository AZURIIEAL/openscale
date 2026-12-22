import type { CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/shared/design-system/Button';
import { StatusPill } from '@/shared/design-system/StatusPill';
import type { PillTone } from '@/shared/design-system/StatusPill';
import { projectPath } from '@/shared/project/rules';
import { runSeconds, secondsLabel, whenLabel } from '../domain/jobs';
import type { CardState, HomeJobRun, JobCard } from '../domain/jobs';

const HISTORY = 14;

const PILL: Record<CardState, { tone: PillTone; label: string }> = {
  failed: { tone: 'crit', label: 'Failed' },
  running: { tone: 'live', label: 'Running' },
  partial: { tone: 'warn', label: 'Finished with problems' },
  succeeded: { tone: 'good', label: 'Succeeded' },
  cancelled: { tone: 'idle', label: 'Stopped' },
  never: { tone: 'idle', label: 'Not run yet' },
};

interface JobCardViewProps {
  card: JobCard;
  slug: string;
  now: Date;
  /** The first failure's log is the screen's main action. */
  isMain: boolean;
  /** Absent when this person or this job can't be run again from here. */
  onRunAgain?: () => void;
  runAgainPending: boolean;
  runAgainError?: string;
}

export function JobCardView({ card, slug, now, isMain, onRunAgain, runAgainPending, runAgainError }: JobCardViewProps) {
  const { state, latest } = card;
  const pill = state === 'running' && latest?.status === 'queued' ? { ...PILL.running, label: 'Waiting to start' } : PILL[state];
  const pipelines = projectPath(slug, 'pipelines');
  const log = latest?.logRunId ? { to: pipelines, state: { selectedRunId: latest.logRunId } } : null;

  return (
    <article className="home-card" data-card={card.key} data-state={state} aria-label={`${card.fullName}: ${pill.label}`}>
      <div className="flex items-start justify-between gap-3">
        <h3 className="home-card-title m-0 min-w-0">{card.title}</h3>
        <span className="pt-0.5">
          <StatusPill status={pill.tone}>{pill.label}</StatusPill>
        </span>
      </div>
      <p className="m-0 text-[13px]" style={{ color: 'var(--text-muted)' }}>
        {card.subtitle}
      </p>

      {state === 'failed' && latest && (
        <>
          <p className="home-reason m-0 mt-2.5" title={latest.error}>
            {latest.step && <>{latest.step}: </>}
            {latest.error?.trim().split('\n')[0] || 'No reason was reported.'}
          </p>
          <div className="home-card-foot flex flex-wrap items-center gap-2">
            {log && (
              <Link to={log.to} state={log.state} className={isMain ? 'os-run-btn' : 'os-btn'}>
                Open the log
              </Link>
            )}
            {onRunAgain && (
              <Button onClick={onRunAgain} disabled={runAgainPending}>
                {runAgainPending ? 'Starting…' : 'Run again'}
              </Button>
            )}
            <span className="text-[13px]" style={{ color: 'var(--text-muted)' }}>
              {whenLabel(latest.finishedAt ?? latest.submittedAt, now)}
            </span>
          </div>
          {runAgainError && (
            <p role="alert" className="m-0 mt-2 text-[13px]" style={{ color: 'var(--danger)' }}>
              It could not be started: {runAgainError}
            </p>
          )}
        </>
      )}

      {state === 'running' && latest && (
        <div className="home-card-foot">
          {latest.stepsTotal > 1 && (
            <div
              className="home-progress mb-2.5"
              role="progressbar"
              aria-label="Steps finished"
              aria-valuemin={0}
              aria-valuemax={latest.stepsTotal}
              aria-valuenow={latest.stepsDone}
            >
              <span style={{ width: `${(latest.stepsDone / latest.stepsTotal) * 100}%` }} />
            </div>
          )}
          <div className="os-tabular-nums flex items-baseline justify-between gap-x-3 text-[13px]" style={{ color: 'var(--text-muted)' }}>
            <span>
              {latest.stepsTotal > 1 && `${latest.stepsDone} of ${latest.stepsTotal} steps done, `}
              {latest.status === 'queued' ? 'waiting' : 'running'} for {secondsLabel(runSeconds(latest, now))}
            </span>
            {log && (
              <Link to={log.to} state={log.state} className="home-link flex-none">
                Watch the log
              </Link>
            )}
          </div>
        </div>
      )}

      {(state === 'succeeded' || state === 'partial' || state === 'cancelled') && latest && (
        <div className="home-card-foot">
          <History runs={card.job.runs} now={now} />
          <div className="os-tabular-nums mt-2.5 flex items-baseline justify-between gap-x-3 text-[13px]" style={{ color: 'var(--text-muted)' }}>
            <span>
              {state === 'cancelled' ? 'Stopped after' : 'Took'} {secondsLabel(runSeconds(latest, now))}, {whenLabel(latest.submittedAt, now, true)}
              {latest.rowsProcessed !== undefined && `, ${latest.rowsProcessed.toLocaleString()} rows`}
            </span>
            {log && (
              <Link to={log.to} state={log.state} className="home-link flex-none" aria-label={`Open the log of ${card.fullName}`}>
                Log
              </Link>
            )}
          </div>
        </div>
      )}

      {state === 'never' && (
        <div className="home-card-foot">
          <Link to={pipelines} className="home-link text-[13px]">
            Open in Pipelines
          </Link>
        </div>
      )}
    </article>
  );
}

function History({ runs, now }: { runs: HomeJobRun[]; now: Date }) {
  const shown = runs.slice(0, HISTORY).reverse();
  const longest = Math.max(1, ...shown.map((r) => runSeconds(r, now)));
  const failed = shown.filter((r) => r.status === 'failed').length;
  const summary = shown.length === 1 ? 'One run so far' : `Last ${shown.length} runs, ${failed === 0 ? 'none' : failed} failed. Taller bars took longer.`;
  return (
    <ol className="home-history" role="img" aria-label={summary} title={summary}>
      {Array.from({ length: HISTORY - shown.length }, (_, i) => (
        <li key={`empty-${i}`} />
      ))}
      {shown.map((r) => (
        <li
          key={r.id}
          data-state={r.status}
          title={`${whenLabel(r.submittedAt, now)}: ${r.status}, ${secondsLabel(runSeconds(r, now))}`}
          style={{ height: `${(runSeconds(r, now) / longest) * 100}%` } as CSSProperties}
        />
      ))}
    </ol>
  );
}
