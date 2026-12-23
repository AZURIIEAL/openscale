import { apiErrorMessage } from '@/shared/auth/rules';
import { Badge } from '@/shared/design-system/Badge';
import { Button } from '@/shared/design-system/Button';
import { Notice } from '@/shared/design-system/Notice';
import { RunButton } from '@/shared/design-system/RunButton';
import { useCurrentProject } from '@/shared/project/useCurrentProject';
import { useSaveColumnTypes } from '../application/useDatasets';
import { changedColumns, COLUMN_TYPES, forExistingColumns, lockedReason, misfits, withColumnType } from '../domain/columnTypes';
import type { ColumnType, ColumnTypes, Dataset } from '../domain/entities';

const muted = { color: 'var(--text-muted)' };

interface ColumnsTabProps {
  dataset: Dataset;
  /** The types being edited; null while none are. */
  draft: ColumnTypes | null;
  onDraft: (types: ColumnTypes | null) => void;
}

/** The dataset's columns and types. Types are inferred from the files; a
 * writer can choose another, which reads the files again. */
export function ColumnsTab({ dataset, draft, onDraft }: ColumnsTabProps) {
  const { can } = useCurrentProject();
  const save = useSaveColumnTypes();

  if (dataset.columns.length === 0) {
    return (
      <p className="m-0" style={muted}>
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
    save.mutate({ name: dataset.name, types }, { onSuccess: () => onDraft(null) });
  }

  return (
    <div className="flex flex-col gap-3">
      {locked && (
        <p className="m-0" style={muted}>
          {locked}
        </p>
      )}
      <div className="os-table-frame">
        <table className="os-table os-table-compact">
          <thead>
            <tr>
              <th>Column</th>
              <th>Type</th>
              {locked === null && <th>Read as</th>}
            </tr>
          </thead>
          <tbody>
            {dataset.columns.map((c) => (
              <tr key={c.name}>
                <td>
                  <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="os-font-mono" style={{ color: 'var(--text-heading)' }}>
                      {c.name}
                    </span>
                    {unfit[c.name] !== undefined && (
                      <Badge tone="warning">
                        {unfit[c.name].toLocaleString()} {unfit[c.name] === 1 ? 'value didn’t' : 'values didn’t'} fit, left empty
                      </Badge>
                    )}
                  </span>
                </td>
                <td className="os-font-mono text-[12px]">{c.type}</td>
                {locked === null && (
                  <td>
                    <span className="flex flex-wrap items-center gap-2">
                      <select
                        className="os-field os-field-sm"
                        aria-label={`Type of ${c.name}`}
                        disabled={save.isPending}
                        value={types[c.name] ?? ''}
                        onChange={(e) => onDraft(withColumnType(types, c.name, (e.target.value || null) as ColumnType | null))}
                      >
                        <option value="">Automatic</option>
                        {COLUMN_TYPES.map((t) => (
                          <option key={t.value} value={t.value}>
                            {t.label}
                          </option>
                        ))}
                      </select>
                      {changed.includes(c.name) && (
                        <span className="text-[12px]" style={muted}>
                          Not applied
                        </span>
                      )}
                    </span>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {changed.length > 0 && locked === null && (
        <div className="flex flex-wrap items-center gap-2">
          <RunButton onClick={apply} disabled={save.isPending}>
            {save.isPending ? 'Applying…' : `Apply ${changed.length === 1 ? '1 change' : `${changed.length} changes`}`}
          </RunButton>
          <Button onClick={() => onDraft(null)} disabled={save.isPending}>
            Discard
          </Button>
          <span className="basis-64 grow text-[13px]" style={muted}>
            Reads the files again. Values that don’t fit the new type are left empty and counted here.
          </span>
        </div>
      )}
      {save.isError && <Notice>{apiErrorMessage(save.error).replace(/^invalid dataset: /, '')}</Notice>}
    </div>
  );
}
