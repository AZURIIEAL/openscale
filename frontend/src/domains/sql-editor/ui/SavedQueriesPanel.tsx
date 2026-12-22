import { ChartColumn, Trash2 } from 'lucide-react';
import { apiErrorMessage } from '@/shared/auth/rules';
import { IconButton } from '@/shared/design-system/IconButton';
import { Empty, Loading, Notice } from '@/shared/design-system/Notice';
import { useCanWrite } from '@/shared/project/useCurrentProject';
import { useDeleteSavedQuery, useSavedQueries } from '../application/useSavedQueries';
import type { SavedQuery } from '../domain/entities';
import { CHART_LABELS } from '../domain/rules';

interface SavedQueriesPanelProps {
  /** The query in the editor, if it was loaded from here. */
  current?: string;
  onSelect: (query: SavedQuery) => void;
}

/** The project's saved queries; click one to load it. A chart line marks the
 * ones shown on the Dashboards screen. */
export function SavedQueriesPanel({ current, onSelect }: SavedQueriesPanelProps) {
  const saved = useSavedQueries();
  const remove = useDeleteSavedQuery();
  const canWrite = useCanWrite();

  if (saved.isLoading) return <Loading>Loading saved queries…</Loading>;
  if (saved.isError || !saved.data) return <Notice>Couldn’t load the saved queries.</Notice>;
  if (saved.data.length === 0) {
    return <Empty title="No saved queries yet">Save a query to keep it for this project. Give it a chart to put it on the Dashboards screen.</Empty>;
  }
  return (
    <>
      {remove.isError && <Notice>Couldn’t delete it: {apiErrorMessage(remove.error)}</Notice>}
      <ul className="os-list">
        {saved.data.map((q) => (
          <li key={q.id} className="sql-row">
            <button type="button" className="os-list-item" title={q.sql} aria-current={q.id === current} onClick={() => onSelect(q)}>
              <span className="os-font-mono block truncate text-[13px]">{q.name}</span>
              {q.chart && (
                <span className="mt-0.5 flex items-center gap-1.5 text-[12px]" style={{ color: 'var(--text-muted)' }}>
                  <ChartColumn size={13} strokeWidth={1.75} aria-hidden="true" /> {CHART_LABELS[q.chart.type]}, on Dashboards
                </span>
              )}
            </button>
            {canWrite && (
              <IconButton
                label={`Delete ${q.name}`}
                disabled={remove.isPending}
                onClick={() => {
                  if (window.confirm(`Delete saved query "${q.name}"?`)) remove.mutate(q.name);
                }}
              >
                <Trash2 size={15} strokeWidth={1.75} aria-hidden="true" />
              </IconButton>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}
