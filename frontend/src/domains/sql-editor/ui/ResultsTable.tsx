import { Download } from 'lucide-react';
import { Button } from '@/shared/design-system/Button';
import { buildCsv, formatCellValue, formatDurationMs, isNumericCell } from '../domain/rules';
import type { QueryResult } from '../domain/entities';

/** Client-side CSV export -- builds the blob from the current result set
 * and triggers a download via a temporary anchor. No backend involved. */
function downloadCsv(result: QueryResult) {
  const csv = buildCsv(result.columns, result.rows);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `openscale-query-${Date.now()}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/** A result as a table, with its size, timing and a CSV download. The
 * columns come from the query, so the cells say which ones are numbers. */
export function ResultsTable({ result, maxHeight }: { result: QueryResult; maxHeight?: number | string }) {
  const numeric = result.columns.map((_, j) => result.rows.some((r) => isNumericCell(r[j])));
  return (
    <div className="flex min-h-0 min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="os-tabular-nums text-[13px]" style={{ color: 'var(--text-muted)' }}>
          {result.truncated ? 'First ' : ''}
          {result.rowCount.toLocaleString()} row{result.rowCount === 1 ? '' : 's'} in {formatDurationMs(result.durationMs)}
          {result.truncated ? '. The query returns more.' : ''}
        </span>
        <Button size="sm" disabled={result.rows.length === 0} onClick={() => downloadCsv(result)}>
          <Download size={14} strokeWidth={1.75} aria-hidden="true" /> {result.truncated ? `Export these ${result.rowCount.toLocaleString()}` : 'Export CSV'}
        </Button>
      </div>
      {result.rows.length === 0 ? (
        <p className="m-0" style={{ color: 'var(--text-muted)' }}>
          The query ran and returned no rows.
        </p>
      ) : (
        <div className="os-table-frame" style={{ maxHeight }} tabIndex={0} role="region" aria-label="Query results">
          <table className="os-table os-table-compact os-font-mono">
            <thead className="os-sticky">
              <tr>
                {result.columns.map((col, i) => (
                  <th key={`${col}-${i}`} className={numeric[i] ? 'os-num' : undefined}>
                    {col}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {result.rows.map((row, i) => (
                <tr key={i}>
                  {row.map((cell, j) => (
                    <td
                      key={j}
                      title={typeof cell === 'number' && !Number.isInteger(cell) ? String(cell) : undefined}
                      className={isNumericCell(cell) || (numeric[j] && (cell === null || cell === undefined)) ? 'os-num' : undefined}
                      style={{ whiteSpace: 'nowrap', color: cell === null || cell === undefined ? 'var(--text-subtle)' : undefined }}
                    >
                      {formatCellValue(cell, result.columns[j])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
