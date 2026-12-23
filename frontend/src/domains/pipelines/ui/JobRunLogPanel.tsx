import { useEffect, useRef } from 'react';
import { Notice } from '@/shared/design-system/Notice';
import { Panel } from '@/shared/design-system/Panel';
import { StatusPill } from '@/shared/design-system/StatusPill';
import { whenLabel } from '@/domains/home/domain/jobs';
import { useJobRunEvents } from '../application/useJobRunEvents';
import type { JobRun } from '../domain/entities';
import { reasonNotInLog } from '../domain/log';
import { runTone, stateLabel } from '../domain/rules';

/** One run's log, live while it runs. `listed` is the run as the history has
 * it: absent when it is on another page, but refreshed by polling, so it has
 * the outcome even while the live connection is down. */
export function JobRunLogPanel({ jobId, listed }: { jobId: string; listed?: JobRun }) {
  const events = useJobRunEvents(jobId);
  const { logLines, lost } = events;
  const run = listed ?? events.run;
  const state = lost ? (listed?.state ?? events.state) : (events.state ?? listed?.state);
  const live = state === 'queued' || state === 'running';
  const reason = state === 'failed' || state === 'partial' ? reasonNotInLog(run?.error, logLines) : undefined;
  const box = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);

  // Follow new lines, unless someone scrolled up to read.
  useEffect(() => {
    if (box.current && atEnd.current) box.current.scrollTop = box.current.scrollHeight;
  }, [logLines]);

  return (
    <Panel className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <h2 className="os-heading m-0">{run ? <span className="os-font-mono">{run.jobType}</span> : 'Run'} log</h2>
        {state && <StatusPill status={runTone(state)}>{stateLabel(state)}</StatusPill>}
        {run && (
          <span className="os-tabular-nums text-[13px]" style={{ color: 'var(--text-muted)' }}>
            {whenLabel(run.startedAt ?? run.submittedAt, new Date())}
          </span>
        )}
      </div>
      {reason && <Notice tone={state === 'partial' ? 'warning' : 'danger'}>{reason}</Notice>}
      {lost && <Notice tone="warning">Can’t reach this run’s log. Trying again{live ? '; the run itself carries on' : ''}.</Notice>}
      <div
        ref={box}
        className="os-well os-font-mono max-h-[280px] overflow-y-auto p-3 text-[12px] leading-relaxed"
        style={{ overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}
        role="log"
        aria-label="Run output"
        tabIndex={0}
        onScroll={(e) => {
          const el = e.currentTarget;
          atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
        }}
      >
        {logLines.length === 0 ? (
          <span style={{ color: 'var(--text-muted)' }}>{lost ? 'The log shows here once the connection is back.' : live || !state ? 'Waiting for output…' : 'This run wrote no output.'}</span>
        ) : (
          logLines.map((line, i) => <div key={i}>{line}</div>)
        )}
      </div>
    </Panel>
  );
}
