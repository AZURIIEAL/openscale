import { ArrowLeft, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Badge } from '@/shared/design-system/Badge';
import { Button } from '@/shared/design-system/Button';
import { IconButton } from '@/shared/design-system/IconButton';
import { Loading, Notice } from '@/shared/design-system/Notice';
import { Panel } from '@/shared/design-system/Panel';
import { StatusPill } from '@/shared/design-system/StatusPill';
import { TabPanel, Tabs } from '@/shared/design-system/Tabs';
import { useUnsavedGuard } from '@/shared/design-system/useUnsavedGuard';
import { apiErrorMessage } from '@/shared/auth/rules';
import { useCurrentProject } from '@/shared/project/useCurrentProject';
import { projectPath } from '@/shared/project/rules';
import { ResultsTable } from '@/domains/sql-editor/ui/ResultsTable';
import { isQueryError } from '@/domains/sql-editor/domain/rules';
import { formatBytes } from '@/domains/data-catalog/domain/rules';
import { useAddDatasetFile, useDatasetPreview, useDatasetProfile, useDeleteDataset } from '../application/useDatasets';
import { formatNullShare, countOf, formatStat, isSupportedFilename, profileWarnings, sourceLabel, statusLabel, statusTone, SUPPORTED_EXTENSIONS } from '../domain/rules';
import { changedColumns, forExistingColumns } from '../domain/columnTypes';
import type { ColumnTypes, Dataset, QualityRule } from '../domain/entities';
import { sameRules } from '../domain/qualityRules';
import { ColumnsTab } from './ColumnsTab';
import { RulesEditor } from './RulesEditor';
import { useIsDemo } from '@/shared/auth/useAuth';

type Tab = 'columns' | 'preview' | 'profile' | 'rules';

interface DatasetDetailProps {
  dataset: Dataset;
  onClose: () => void;
}

/** One dataset: schema, a 20-row preview, the column profile, its quality
 * rules, plus add-file, open-in-SQL and delete. */
export function DatasetDetail({ dataset, onClose }: DatasetDetailProps) {
  const [tab, setTab] = useState<Tab>('columns');
  const [badFile, setBadFile] = useState<string | null>(null);
  const navigate = useNavigate();
  const { slug, can } = useCurrentProject();
  const canWrite = can('write');
  const demo = useIsDemo();
  const addFile = useAddDatasetFile();
  const remove = useDeleteDataset();
  const fileInput = useRef<HTMLInputElement>(null);
  const ready = dataset.status === 'ready';
  // Edits live here, not in their tabs, so looking at another tab keeps them.
  // Null while nothing is edited, so changes made elsewhere show through.
  const [rules, setRules] = useState<QualityRule[] | null>(null);
  const [types, setTypes] = useState<ColumnTypes | null>(null);
  const rulesEdited = canWrite && rules !== null && !sameRules(rules, dataset.rules);
  const typesEdited = canWrite && types !== null && changedColumns(forExistingColumns(dataset.columnTypes, dataset.columns), types).length > 0;
  const deleting = remove.isPending || remove.isSuccess;
  const guard = useUnsavedGuard((rulesEdited || typesEdited) && !deleting, `your changes to ${dataset.name}`);

  function openInSql() {
    navigate(projectPath(slug, 'sql-editor'), { state: { prefillSql: `select *\nfrom ${dataset.name}\nlimit 20;` } });
  }

  function onPickFile(file: File | undefined) {
    if (!file) return;
    const supported = isSupportedFilename(file.name);
    setBadFile(supported ? null : file.name);
    if (supported) addFile.mutate({ name: dataset.name, input: { file } });
  }

  function onDelete() {
    if (!window.confirm(`Delete dataset "${dataset.name}" and its files? This cannot be undone.`)) return;
    remove.mutate(dataset.name, { onSuccess: onClose });
  }

  return (
    <Panel className="flex min-w-0 flex-col gap-4">
      {guard.dialog}
      <button type="button" className="datasets-back os-link inline-flex items-center gap-1.5 self-start" onClick={onClose}>
        <ArrowLeft size={15} strokeWidth={1.75} aria-hidden="true" /> All datasets
      </button>

      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="min-w-0 flex-1 basis-64">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h2 className="os-heading os-font-mono m-0" style={{ overflowWrap: 'anywhere' }}>
              {dataset.name}
            </h2>
            <StatusPill status={statusTone(dataset.status)}>{statusLabel(dataset.status)}</StatusPill>
            <Badge>{dataset.layer}</Badge>
          </div>
          <p className="os-tabular-nums m-0 mt-1.5">
            {countOf(dataset.rowCount, 'row')}, {countOf(dataset.columns.length, 'column')}
            {dataset.sizeBytes !== undefined && `, ${formatBytes(dataset.sizeBytes)}`}
          </p>
          <p className="m-0 mt-0.5 text-[12px]" style={{ color: 'var(--text-muted)', overflowWrap: 'anywhere' }}>
            {sourceLabel(dataset)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={openInSql} disabled={!ready} title={ready ? undefined : 'Available once the dataset is ready'}>
            Open in SQL
          </Button>
          {/* A job owns a derived dataset's files; re-run the job instead. */}
          {canWrite && dataset.source.kind !== 'derived' && (
            <>
              <input
                ref={fileInput}
                type="file"
                hidden
                accept={SUPPORTED_EXTENSIONS.join(',')}
                onChange={(e) => {
                  onPickFile(e.target.files?.[0]);
                  // So picking the same file again still counts as a change.
                  e.target.value = '';
                }}
              />
              <Button onClick={() => fileInput.current?.click()} disabled={addFile.isPending}>
                {addFile.isPending ? 'Uploading…' : 'Add file'}
              </Button>
            </>
          )}
          {canWrite && !demo && (
            <Button onClick={onDelete} disabled={remove.isPending} danger>
              {remove.isPending ? 'Deleting…' : 'Delete'}
            </Button>
          )}
          <IconButton className="datasets-close" label="Close dataset" onClick={onClose}>
            <X size={18} strokeWidth={1.75} aria-hidden="true" />
          </IconButton>
        </div>
      </div>

      {dataset.error && <Notice>{dataset.error}</Notice>}
      {badFile && <Notice>Couldn’t add {badFile}. Use CSV, TSV, Parquet or JSON lines; .gz is fine.</Notice>}
      {addFile.isError && <Notice>Couldn’t add the file: {apiErrorMessage(addFile.error)}</Notice>}
      {remove.isError && <Notice>Couldn’t delete the dataset: {apiErrorMessage(remove.error)}</Notice>}

      <Tabs<Tab>
        id="dataset"
        label={`Views of ${dataset.name}`}
        value={tab}
        onChange={setTab}
        items={[
          { value: 'columns', label: typesEdited ? 'Columns, edited' : 'Columns' },
          { value: 'preview', label: 'Preview' },
          { value: 'profile', label: 'Profile' },
          { value: 'rules', label: rulesEdited ? 'Rules, edited' : dataset.rules.length ? `Rules (${dataset.rules.length})` : 'Rules' },
        ]}
      />
      <TabPanel id="dataset" value={tab} className="min-w-0">
        {tab === 'columns' && <ColumnsTab dataset={dataset} draft={types} onDraft={setTypes} />}
        {tab === 'preview' && (ready ? <PreviewTab name={dataset.name} /> : <NotReady />)}
        {tab === 'profile' && (ready ? <ProfileTab name={dataset.name} /> : <NotReady />)}
        {tab === 'rules' && <RulesEditor dataset={dataset} draft={rules ?? dataset.rules} onDraft={setRules} />}
      </TabPanel>
    </Panel>
  );
}

function NotReady() {
  return (
    <p className="m-0" style={{ color: 'var(--text-muted)' }}>
      Available once the dataset is ready.
    </p>
  );
}

function PreviewTab({ name }: { name: string }) {
  const { data, isLoading, isError } = useDatasetPreview(name, 20);
  if (isLoading) return <Loading>Loading preview…</Loading>;
  if (isError || !data) return <Notice>Couldn’t load the preview.</Notice>;
  if (isQueryError(data)) return <Notice>{data.error}</Notice>;
  return <ResultsTable result={data} />;
}

function ProfileTab({ name }: { name: string }) {
  const { data, isLoading, isError } = useDatasetProfile(name);
  if (isLoading) return <Loading>Profiling columns…</Loading>;
  if (isError || !data) return <Notice>Couldn’t load the profile.</Notice>;
  if (data.error) return <Notice>{data.error}</Notice>;
  return (
    <div className="os-table-frame">
      <table className="os-table os-table-compact">
        <thead>
          <tr>
            <th>Column</th>
            <th>Type</th>
            <th className="os-num">Nulls</th>
            <th className="os-num">Distinct</th>
            <th>Min</th>
            <th>Max</th>
            <th className="os-num">Mean</th>
            <th>Worth a look</th>
          </tr>
        </thead>
        <tbody>
          {data.columns.map((c) => {
            const warnings = profileWarnings(c, data.rowCount);
            return (
              <tr key={c.name}>
                <td className="os-font-mono" style={{ color: 'var(--text-heading)' }}>
                  {c.name}
                </td>
                <td className="os-font-mono text-[12px]">{c.type}</td>
                <td className="os-num">{formatNullShare(c.nullShare)}</td>
                <td className="os-num">{c.distinct?.toLocaleString() ?? '—'}</td>
                <td className="os-font-mono whitespace-nowrap">{formatStat(c.min, c.name)}</td>
                <td className="os-font-mono whitespace-nowrap">{formatStat(c.max, c.name)}</td>
                <td className="os-num">{formatStat(c.mean, c.name)}</td>
                <td>{warnings.length > 0 && <Badge tone="warning">{warnings.join(', ')}</Badge>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
