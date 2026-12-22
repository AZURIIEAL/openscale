import { ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { IconButton } from '@/shared/design-system/IconButton';
import { Empty, Loading, Notice } from '@/shared/design-system/Notice';
import { useCatalog } from '../application/useCatalog';
import { qualifiedTableName } from '../domain/rules';
import type { CatalogTable } from '../domain/entities';

function TableRow({ table, onInsert }: { table: CatalogTable; onInsert: (text: string) => void }) {
  const [open, setOpen] = useState(false);
  const name = qualifiedTableName(table.schema, table.table);
  return (
    <li>
      <div className="sql-row">
        <IconButton label={open ? `Hide the columns of ${name}` : `Show the columns of ${name}`} aria-expanded={open} onClick={() => setOpen(!open)}>
          <ChevronRight size={15} strokeWidth={1.75} aria-hidden="true" style={{ transform: open ? 'rotate(90deg)' : undefined }} />
        </IconButton>
        <button type="button" className="os-list-item os-font-mono truncate" style={{ fontSize: 13 }} onClick={() => onInsert(name)} title={`Insert ${name} into the query`}>
          {name}
        </button>
      </div>
      {open && (
        <ul className="os-list mb-2 ml-9">
          {table.columns.map((col) => (
            <li key={col.name}>
              <button
                type="button"
                className="os-list-item os-font-mono flex items-baseline justify-between gap-2"
                style={{ padding: '4px 10px', fontSize: 12 }}
                onClick={() => onInsert(col.name)}
                title={`Insert ${col.name} into the query`}
              >
                <span className="truncate">{col.name}</span>
                <span className="flex-none" style={{ color: 'var(--text-subtle)' }}>
                  {col.type}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

/** Every dataset that can be queried, with its columns. Clicking a name puts
 * it into the query at the cursor. */
export function CatalogPanel({ onInsert }: { onInsert: (text: string) => void }) {
  const { data, isLoading, isError } = useCatalog();
  if (isLoading) return <Loading>Loading datasets…</Loading>;
  if (isError || !data) return <Notice>Couldn’t load the datasets. Is the control-plane running?</Notice>;
  if (data.length === 0) {
    return (
      <Empty title="Nothing to query yet">
        Upload or fetch a dataset in the{' '}
        <Link className="os-link" to="../data-catalog">
          Data Catalog
        </Link>
        . It appears here once it’s ingested.
      </Empty>
    );
  }
  return (
    <ul className="os-list">
      {data.map((table) => (
        <TableRow key={`${table.schema}.${table.table}`} table={table} onInsert={onInsert} />
      ))}
    </ul>
  );
}
