import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/shared/design-system/Button';
import { IconButton } from '@/shared/design-system/IconButton';
import { Panel } from '@/shared/design-system/Panel';
import { PanelHeader } from '@/shared/design-system/PanelHeader';
import { StatusPill } from '@/shared/design-system/StatusPill';
import { whenLabel } from '@/domains/home/domain/jobs';
import type { JobRun } from '../domain/entities';
import { runTone, formatRunDuration, formatRunRows, stateLabel } from '../domain/rules';

interface JobRunsTableProps {
  runs: JobRun[];
  selectedRunId?: string | null;
  onSelect: (runId: string) => void;
  page: number;
  hasMore: boolean;
  onPageChange: (page: number) => void;
  /** Omitted for viewers, who can't clear history. */
  onClear?: () => void;
  clearing?: boolean;
}

const CONFIRM_TIMEOUT_MS = 4000;

/** Clicking once arms it (it disarms after a few seconds); clicking again
 * clears. */
function ClearHistoryButton({ onClear, clearing }: { onClear: () => void; clearing?: boolean }) {
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    if (!confirming) return;
    const timer = setTimeout(() => setConfirming(false), CONFIRM_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [confirming]);

  return (
    <Button
      size="sm"
      disabled={clearing}
      danger={confirming}
      onClick={() => {
        setConfirming(!confirming);
        if (confirming) onClear();
      }}
    >
      {clearing ? 'Clearing…' : confirming ? 'Confirm clear?' : 'Clear history'}
    </Button>
  );
}

/** The project's job runs, newest first. Picking one shows its log. */
export function JobRunsTable({ runs, selectedRunId, onSelect, page, hasMore, onPageChange, onClear, clearing }: JobRunsTableProps) {
  const now = new Date();
  const time = (iso?: string) => (iso ? whenLabel(iso, now) : '—');
  return (
    <Panel className="flex flex-col gap-4">
      <PanelHeader title="Run history" intro="Every job that ran, on its own or in a pipeline. Pick one to read its log.">
        {onClear && runs.length > 0 && <ClearHistoryButton onClear={onClear} clearing={clearing} />}
      </PanelHeader>
      {runs.length === 0 ? (
        <p className="m-0" style={{ color: 'var(--text-muted)' }}>
          No runs yet.
        </p>
      ) : (
        <div className="os-table-frame">
          <table className="os-table">
            <thead>
              <tr>
                <th>Job</th>
                <th>Status</th>
                <th className="os-num">Submitted</th>
                <th className="os-num">Started</th>
                <th className="os-num">Ended</th>
                <th className="os-num">Duration</th>
                <th className="os-num">Rows</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((run) => (
                <tr key={run.id} className="os-row-link os-selectable" aria-selected={run.id === selectedRunId}>
                  <td>
                    <button
                      type="button"
                      className="os-row-target os-font-mono cursor-pointer text-left font-semibold"
                      style={{ color: 'var(--text-heading)' }}
                      onClick={() => onSelect(run.id)}
                    >
                      {run.jobType}
                    </button>
                  </td>
                  <td>
                    <StatusPill status={runTone(run.state)}>{stateLabel(run.state)}</StatusPill>
                  </td>
                  <td className="os-num">{time(run.submittedAt)}</td>
                  <td className="os-num">{time(run.startedAt)}</td>
                  <td className="os-num">{time(run.finishedAt)}</td>
                  <td className="os-num">{formatRunDuration(run.startedAt, run.finishedAt, run.state)}</td>
                  <td className="os-num">{formatRunRows(run.rowsProcessed)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {(page > 0 || hasMore) && (
        <div className="flex items-center justify-end gap-1" style={{ color: 'var(--text-muted)' }}>
          <span className="os-tabular-nums mr-2 text-[13px]">Page {page + 1}</span>
          <IconButton label="Newer runs" disabled={page === 0} onClick={() => onPageChange(page - 1)}>
            <ChevronLeft size={18} strokeWidth={1.75} aria-hidden="true" />
          </IconButton>
          <IconButton label="Older runs" disabled={!hasMore} onClick={() => onPageChange(page + 1)}>
            <ChevronRight size={18} strokeWidth={1.75} aria-hidden="true" />
          </IconButton>
        </div>
      )}
    </Panel>
  );
}
