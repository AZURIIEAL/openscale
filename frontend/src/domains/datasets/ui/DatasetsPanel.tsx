import { Plus, Search } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Button } from '@/shared/design-system/Button';
import { Empty, Loading, Notice } from '@/shared/design-system/Notice';
import { Panel } from '@/shared/design-system/Panel';
import { PanelHeader } from '@/shared/design-system/PanelHeader';
import { RunButton } from '@/shared/design-system/RunButton';
import { StatusPill } from '@/shared/design-system/StatusPill';
import { formatBytes } from '@/domains/data-catalog/domain/rules';
import { whenLabel } from '@/domains/home/domain/jobs';
import { useCanWrite } from '@/shared/project/useCurrentProject';
import { useDatasets } from '../application/useDatasets';
import type { Dataset } from '../domain/entities';
import { countOf, filterDatasets, formatRows, statusLabel, statusTone } from '../domain/rules';
import { AddDatasetDialog } from './AddDatasetDialog';
import { DatasetDetail } from './DatasetDetail';
import './datasets.css';

/** From here on, finding a dataset by eye gets slow. */
const FILTER_FROM = 7;

/**
 * The project's datasets as a table. Opening one keeps the list beside it on
 * a wide screen and replaces the list on a narrow one. The open dataset is in
 * the address (?dataset=name), so Back and shared links work.
 */
export function DatasetsPanel() {
  const { data, isLoading, isError, refetch } = useDatasets();
  const canWrite = useCanWrite();
  const [adding, setAdding] = useState(false);
  const [filter, setFilter] = useState('');
  const [params, setParams] = useSearchParams();
  const open = data?.find((d) => d.name === params.get('dataset'));
  const shown = filterDatasets(data ?? [], filter);

  function select(name: string | null) {
    setParams((p) => {
      if (name === null) p.delete('dataset');
      else p.set('dataset', name);
      return p;
    });
  }

  const filterField = (data?.length ?? 0) >= FILTER_FROM && (
    <label className="os-field flex w-full items-center gap-2" style={{ maxWidth: open ? undefined : 320 }}>
      <Search size={15} strokeWidth={1.75} aria-hidden="true" style={{ color: 'var(--text-muted)', flex: 'none' }} />
      <input
        type="search"
        aria-label="Filter datasets"
        placeholder="Filter by name, layer or source"
        className="w-full min-w-0 bg-transparent outline-none"
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
      />
    </label>
  );
  const noMatch = shown.length === 0 && (
    <p className="m-0" style={{ color: 'var(--text-muted)' }}>
      No dataset matches “{filter}”.
    </p>
  );
  const addButton = (
    <RunButton onClick={() => setAdding(true)}>
      <Plus size={16} strokeWidth={2} aria-hidden="true" /> Add data
    </RunButton>
  );

  return (
    <div className="datasets" data-open={open !== undefined}>
      <Panel className="datasets-list flex min-w-0 flex-col gap-4">
        <PanelHeader
          title="Datasets"
          intro={open ? undefined : 'Each dataset is a table you can query by name in the SQL Editor. Files land in the lake as Parquet.'}
        >
          {canWrite && data && data.length > 0 && (open ? <Button size="sm" onClick={() => setAdding(true)}>Add data</Button> : addButton)}
        </PanelHeader>

        {isLoading ? (
          <Loading>Loading datasets…</Loading>
        ) : isError || !data ? (
          <div className="flex flex-wrap items-center gap-3">
            <Notice>Couldn’t load the datasets. Is the control-plane running?</Notice>
            <Button size="sm" onClick={() => refetch()}>
              Try again
            </Button>
          </div>
        ) : data.length === 0 ? (
          <Empty title="No datasets yet" action={canWrite && addButton}>
            {canWrite
              ? 'Upload a CSV or Parquet file, or point at a URL, to get started.'
              : 'Datasets appear here once someone who can edit this project adds data.'}
          </Empty>
        ) : (
          <>
            {filterField}
            {noMatch || (open ? <NameList datasets={shown} current={open.name} onSelect={select} /> : <DatasetTable datasets={shown} onSelect={select} />)}
          </>
        )}
      </Panel>

      {open && <DatasetDetail key={open.id} dataset={open} onClose={() => select(null)} />}

      {adding && (
        <AddDatasetDialog
          onClose={() => setAdding(false)}
          onCreated={(name) => {
            setAdding(false);
            select(name);
          }}
        />
      )}
    </div>
  );
}

function DatasetTable({ datasets, onSelect }: { datasets: Dataset[]; onSelect: (name: string) => void }) {
  const now = new Date();
  return (
    <div className="os-table-frame">
      <table className="os-table">
        <thead>
          <tr>
            <th>Name</th>
            <th>Status</th>
            <th className="datasets-wide">Layer</th>
            <th className="os-num">Rows</th>
            <th className="os-num datasets-wide">Columns</th>
            <th className="os-num datasets-wide">Size</th>
            <th className="os-num datasets-wide">Updated</th>
          </tr>
        </thead>
        <tbody>
          {datasets.map((ds) => (
            <tr key={ds.id} className="os-row-link">
              <td>
                <button
                  type="button"
                  onClick={() => onSelect(ds.name)}
                  className="os-row-target os-font-mono cursor-pointer text-left font-semibold"
                  style={{ color: 'var(--text-heading)', overflowWrap: 'anywhere' }}
                >
                  {ds.name}
                </button>
              </td>
              <td>
                <StatusPill status={statusTone(ds.status)}>{statusLabel(ds.status)}</StatusPill>
              </td>
              <td className="datasets-wide">{ds.layer}</td>
              <td className="os-num">{formatRows(ds.rowCount)}</td>
              <td className="os-num datasets-wide">{ds.columns.length || '—'}</td>
              <td className="os-num datasets-wide">{ds.sizeBytes !== undefined ? formatBytes(ds.sizeBytes) : '—'}</td>
              <td className="os-num datasets-wide">{whenLabel(ds.updatedAt, now)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function NameList({ datasets, current, onSelect }: { datasets: Dataset[]; current: string; onSelect: (name: string) => void }) {
  return (
    <ul className="os-list -mx-2">
      {datasets.map((ds) => (
        <li key={ds.id}>
          <button type="button" className="os-list-item" aria-current={ds.name === current} onClick={() => onSelect(ds.name)}>
            <span className="os-font-mono block truncate text-[13px] font-medium">{ds.name}</span>
            <span className="os-tabular-nums mt-0.5 flex items-center justify-between gap-2 text-[12px]" style={{ color: 'var(--text-muted)' }}>
              {countOf(ds.rowCount, 'row')}
              {ds.status !== 'ready' && <StatusPill status={statusTone(ds.status)}>{statusLabel(ds.status)}</StatusPill>}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
