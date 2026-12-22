import type { ReactNode } from 'react';
import type { Status } from '@/shared/types/status';

/** A status, or `live` for running and queued work, or `idle` for a run
 * that was stopped on purpose. */
export type PillTone = Status | 'live' | 'idle';

interface StatusPillProps {
  status: PillTone;
  children: ReactNode;
}

const statusClass: Record<PillTone, string> = {
  good: 'os-status-pill-good',
  warn: 'os-status-pill-warn',
  crit: 'os-status-pill-crit',
  live: 'os-status-pill-live',
  idle: 'os-status-pill-idle',
};

/** Compact text+dot status badge -- for table rows, list items, run status. */
export function StatusPill({ status, children }: StatusPillProps) {
  return (
    <span className={`os-status-pill ${statusClass[status]}`}>
      <span className="os-dot" />
      {children}
    </span>
  );
}
