import { Button } from '@/shared/design-system/Button';
import { Empty } from '@/shared/design-system/Notice';
import { StatusPill } from '@/shared/design-system/StatusPill';
import { whenLabel } from '@/domains/home/domain/jobs';
import type { QueryHistoryEntry } from '../domain/entities';

interface QueryHistoryPanelProps {
  entries: QueryHistoryEntry[];
  onSelect: (sql: string) => void;
  onClear: () => void;
}

/** What was run from this browser (see application/useQueryHistory.ts);
 * click an entry to load it back into the editor. */
export function QueryHistoryPanel({ entries, onSelect, onClear }: QueryHistoryPanelProps) {
  if (entries.length === 0) return <Empty title="No history yet">Queries you run appear here, kept in this browser only.</Empty>;
  const now = new Date();
  return (
    <>
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
          Kept in this browser only
        </span>
        <Button size="sm" onClick={onClear}>
          Clear history
        </Button>
      </div>
      <ul className="os-list">
        {entries.map((entry, i) => (
          <li key={i}>
            <button type="button" className="os-list-item" onClick={() => onSelect(entry.sql)} title={entry.sql}>
              <span className="os-font-mono block truncate text-[12px]">{entry.sql}</span>
              <span className="os-tabular-nums mt-0.5 flex items-center gap-2 text-[12px]" style={{ color: 'var(--text-muted)' }}>
                {!entry.success && <StatusPill status="crit">Failed</StatusPill>}
                {entry.success && entry.rowCount !== undefined && `${entry.rowCount.toLocaleString()} ${entry.rowCount === 1 ? 'row' : 'rows'}`}
                <span className="ml-auto">{whenLabel(entry.ranAt, now)}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}
