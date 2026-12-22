import { useEffect, useRef } from 'react';
import { Panel } from '@/shared/design-system/Panel';
import { StatusPill } from '@/shared/design-system/StatusPill';
import { whenLabel } from '@/domains/home/domain/jobs';
import { useJobRunEvents } from '../application/useJobRunEvents';
import type { JobRun } from '../domain/entities';
import { runTone, stateLabel } from '../domain/rules';

/** One run's log, live while it runs. `run` is absent until the run is in
 * the loaded history. */
export function JobRunLogPanel({ jobId, run }: { jobId: string; run?: JobRun }) {
  const { state, logLines } = useJobRunEvents(jobId);
  const live = state === 'queued' || state === 'running';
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
          <span style={{ color: 'var(--text-muted)' }}>{live || !state ? 'Waiting for output…' : 'This run wrote no output.'}</span>
        ) : (
          logLines.map((line, i) => <div key={i}>{line}</div>)
        )}
      </div>
    </Panel>
  );
}
