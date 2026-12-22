import { useState } from 'react';
import { Badge } from '@/shared/design-system/Badge';
import { Well } from '@/shared/design-system/Well';
import { useCurrentProject } from '@/shared/project/useCurrentProject';
import { useSaveColumnTypes } from '../application/useDatasets';
import { changedColumns, COLUMN_TYPES, forExistingColumns, lockedReason, misfits, withColumnType } from '../domain/columnTypes';
import type { ColumnType, ColumnTypes, Dataset } from '../domain/entities';
import { ActionButton } from './ActionButton';

const muted = { color: 'var(--text-muted)' };

/** The dataset's columns and types. Types are inferred from the files; a
 * writer can choose another, which reads the files again. */
export function ColumnsTab({ dataset }: { dataset: Dataset }) {
  const { can } = useCurrentProject();
  const save = useSaveColumnTypes();
  // Null while nothing is edited, so a finished ingest shows through.
  const [draft, setDraft] = useState<ColumnTypes | null>(null);

  if (dataset.columns.length === 0) {
    return (
      <p className="m-0 text-[12px]" style={muted}>
        The schema is inferred during ingest.
      </p>
    );
  }

  const saved = forExistingColumns(dataset.columnTypes, dataset.columns);
  const types = draft ?? saved;
  const changed = changedColumns(saved, types);
  const locked = lockedReason(dataset, can('write'));
  const unfit = misfits(dataset);

  function apply() {
    save.mutate({ name: dataset.name, types }, { onSuccess: () => setDraft(null) });
  }

  return (
    <div className="flex flex-col gap-3">
      <Well className="flex flex-col gap-1 px-4 py-3">
        {dataset.columns.map((c) => (
          <div key={c.name} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <span className="os-font-mono min-w-0 truncate text-[12px]" style={{ color: 'var(--text-body)' }}>
              {c.name}
            </span>
            <span className="ml-auto flex flex-wrap items-center justify-end gap-2">
              {unfit[c.name] !== undefined && (
                <Badge tone="warning">
                  {unfit[c.name].toLocaleString()} {unfit[c.name] === 1 ? "value didn't" : "values didn't"} fit, left empty
                </Badge>
              )}
              <span className="os-font-mono text-[11px]" style={{ color: 'var(--text-subtle)' }}>
                {c.type}
              </span>
              {locked === null && (
                <select
                  className="os-well rounded-lg px-2 py-1 text-[12px]"
                  style={{ border: 'none', color: changed.includes(c.name) ? 'var(--text-heading)' : 'var(--text-body)' }}
                  aria-label={`Type of ${c.name}`}
                  disabled={save.isPending}
                  value={types[c.name] ?? ''}
                  onChange={(e) => setDraft(withColumnType(types, c.name, (e.target.value || null) as ColumnType | null))}
                >
                  <option value="">Automatic</option>
                  {COLUMN_TYPES.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
              )}
            </span>
          </div>
        ))}
      </Well>
      {locked && (
        <p className="m-0 text-[12px]" style={muted}>
          {locked}
        </p>
      )}
      {changed.length > 0 && locked === null && (
        <div className="flex flex-wrap items-center gap-2">
          <ActionButton onClick={apply} disabled={save.isPending}>
            {save.isPending ? 'Applying…' : `Apply ${changed.length === 1 ? '1 change' : `${changed.length} changes`}`}
          </ActionButton>
          <ActionButton onClick={() => setDraft(null)} disabled={save.isPending}>
            Discard
          </ActionButton>
          <span className="text-[12px]" style={muted}>
            Reads the files again. Values that don’t fit the new type are left empty and counted here.
          </span>
        </div>
      )}
      {save.isError && (
        <p className="m-0 text-[12px]" style={{ color: 'var(--danger)' }}>
          {save.error.message.replace(/^\w+ \S+ failed: \d+ /, '').replace(/^invalid dataset: /, '')}
        </p>
      )}
    </div>
  );
}
