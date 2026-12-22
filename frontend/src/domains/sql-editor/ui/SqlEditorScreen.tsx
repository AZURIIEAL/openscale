import { PanelLeftClose, PanelLeftOpen, Play } from 'lucide-react';
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { useLocation } from 'react-router-dom';
import { apiErrorMessage } from '@/shared/auth/rules';
import { Button } from '@/shared/design-system/Button';
import { IconButton } from '@/shared/design-system/IconButton';
import { Notice } from '@/shared/design-system/Notice';
import { Panel } from '@/shared/design-system/Panel';
import { RunButton } from '@/shared/design-system/RunButton';
import { Spinner } from '@/shared/design-system/Spinner';
import { TabPanel, Tabs } from '@/shared/design-system/Tabs';
import { useCanWrite } from '@/shared/project/useCurrentProject';
import { useCatalog } from '../application/useCatalog';
import { isWide, useEditorLayout } from '../application/useEditorLayout';
import { useQueryHistory } from '../application/useQueryHistory';
import { useRunQuery } from '../application/useRunQuery';
import type { CatalogTable, QueryResult, SavedQuery } from '../domain/entities';
import { isQueryError } from '../domain/rules';
import { SPLIT_DEFAULT, splitForKey } from '../domain/split';
import { CatalogPanel } from './CatalogPanel';
import { QueryEditor, type QueryEditorHandle } from './QueryEditor';
import { QueryHistoryPanel } from './QueryHistoryPanel';
import { ResultsTable } from './ResultsTable';
import { SavedQueriesPanel } from './SavedQueriesPanel';
import { SaveQueryBar } from './SaveQueryBar';
import './sql-editor.css';

type List = 'datasets' | 'saved' | 'history';

const NO_TABLES: CatalogTable[] = [];
const RUN_KEYS = /Mac|iPhone|iPad/.test(navigator.userAgent) ? '⌘ Enter runs it' : 'Ctrl Enter runs it';

/** A search result for a specific table (see shared/search) lands here
 * with a ready-to-run SELECT already filled in, via react-router
 * navigation state, read once on mount. */
interface SqlEditorNavState {
  prefillSql?: string;
}

/**
 * Read-only SELECT/WITH queries, run through the DuckDB query engine over
 * the project's own datasets, each exposed as a view named after it. The query
 * and its results stay in view together; the lists fold away. The default query is `select *` from the project's first dataset.
 */
export function SqlEditorScreen() {
  const canWrite = useCanWrite();
  const navState = useLocation().state as SqlEditorNavState | null;
  const catalog = useCatalog();
  const firstTable = catalog.data?.[0];
  const defaultSql = firstTable
    ? `select *\nfrom ${firstTable.table}\nlimit 20;`
    : '-- Upload a dataset in the Data Catalog, then query it here by name.\nselect 1;';
  const [sql, setSql] = useState(navState?.prefillSql ?? defaultSql);
  // The dataset list arrives after first render; seed the default query
  // then, but only while the editor still holds the placeholder (never
  // over something the user typed).
  useEffect(() => {
    if (firstTable) {
      setSql((current) => (current.startsWith('-- Upload a dataset') ? defaultSql : current));
    }
  }, [firstTable, defaultSql]);
  const [loaded, setLoaded] = useState<SavedQuery>();
  const [list, setList] = useState<List>('datasets');
  const [saving, setSaving] = useState(false);
  const layout = useEditorLayout();
  const editor = useRef<QueryEditorHandle>(null);
  const work = useRef<HTMLDivElement>(null);
  const runQuery = useRunQuery();
  const { entries, addEntry, clear } = useQueryHistory();
  // The last result that worked stays while the next query runs or fails.
  const [result, setResult] = useState<QueryResult>();

  const pending = runQuery.isPending;
  const outcome = runQuery.data;
  const error = outcome && isQueryError(outcome) ? outcome.error : runQuery.isError ? apiErrorMessage(runQuery.error) : undefined;

  function handleRun() {
    const trimmed = sql.trim();
    if (!trimmed || pending) return;
    runQuery.mutate(trimmed, {
      onSuccess: (data) => {
        const failed = isQueryError(data);
        if (!failed) setResult(data);
        addEntry({ sql: trimmed, ranAt: new Date().toISOString(), success: !failed, rowCount: failed ? undefined : data.rowCount });
      },
    });
  }

  /** Puts a saved or past query in the editor. Where the lists sit above it
   * they fold away, so the query is what you see. */
  function load(text: string) {
    setSql(text);
    if (!isWide()) layout.setSide(false);
  }

  function drag(e: PointerEvent<HTMLDivElement>) {
    if (!e.currentTarget.hasPointerCapture(e.pointerId) || !work.current) return;
    const box = work.current.getBoundingClientRect();
    layout.setSplit(((e.clientY - box.top) / box.height) * 100);
  }

  return (
    <div className="sql" data-side={layout.side}>
      {layout.side && (
        <Panel className="sql-side" size="sm">
          <div className="flex items-start gap-1">
            <div className="min-w-0 flex-1">
              <Tabs<List>
                id="sql-lists"
                label="Datasets, saved queries and history"
                value={list}
                onChange={setList}
                items={[
                  { value: 'datasets', label: 'Datasets' },
                  { value: 'saved', label: 'Saved' },
                  { value: 'history', label: 'History' },
                ]}
              />
            </div>
            <IconButton label="Hide the side panel" className="-mr-2" onClick={() => layout.setSide(false)}>
              <PanelLeftClose size={17} strokeWidth={1.75} aria-hidden="true" />
            </IconButton>
          </div>
          <TabPanel id="sql-lists" value={list}>
            {list === 'datasets' && <CatalogPanel onInsert={(text) => editor.current?.insert(text)} />}
            {list === 'saved' && (
              <SavedQueriesPanel
                current={loaded?.id}
                onSelect={(q) => {
                  setLoaded(q);
                  load(q.sql);
                }}
              />
            )}
            {list === 'history' && (
              <QueryHistoryPanel
                entries={entries}
                onSelect={(text) => {
                  setLoaded(undefined);
                  load(text);
                }}
                onClear={clear}
              />
            )}
          </TabPanel>
        </Panel>
      )}

      <div className="sql-work" ref={work} style={{ '--split': `${layout.split}%` } as CSSProperties}>
        <Panel className="sql-query" style={{ padding: 0 }}>
          <div className="flex flex-wrap items-center gap-2 px-5 py-3">
            {!layout.side && (
              <IconButton label="Show datasets, saved queries and history" className="-ml-2" onClick={() => layout.setSide(true)}>
                <PanelLeftOpen size={17} strokeWidth={1.75} aria-hidden="true" />
              </IconButton>
            )}
            <h2 className={`os-heading m-0 min-w-0 truncate ${loaded ? 'os-font-mono' : ''}`}>{loaded?.name ?? 'Query'}</h2>
            <div className="ml-auto flex flex-wrap items-center gap-2">
              <span className="os-kbd hidden sm:inline">{RUN_KEYS}</span>
              <Button
                disabled={sql.length === 0}
                onClick={() => {
                  setSql('');
                  setLoaded(undefined);
                }}
              >
                Clear
              </Button>
              {canWrite && (
                <Button aria-expanded={saving} onClick={() => setSaving(!saving)}>
                  Save
                </Button>
              )}
              <RunButton disabled={pending || sql.trim() === ''} onClick={handleRun}>
                {pending ? <Spinner /> : <Play size={15} strokeWidth={2} aria-hidden="true" />}
                {pending ? 'Running…' : 'Run'}
              </RunButton>
            </div>
          </div>
          {canWrite && saving && <SaveQueryBar key={loaded?.id} sql={sql} columns={result?.columns ?? []} initial={loaded} />}
          <QueryEditor ref={editor} sql={sql} onChange={setSql} onRun={handleRun} tables={catalog.data ?? NO_TABLES} />
          {error && !pending && (
            <div className="os-font-mono max-h-32 flex-none overflow-y-auto px-5 py-3">
              <Notice>{error}</Notice>
            </div>
          )}
        </Panel>

        <div
          className="sql-divider"
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize the query and the results"
          aria-valuenow={layout.split}
          aria-valuemin={20}
          aria-valuemax={80}
          tabIndex={0}
          onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
          onPointerMove={drag}
          onDoubleClick={() => layout.setSplit(SPLIT_DEFAULT)}
          onKeyDown={(e) => {
            const next = splitForKey(e.key, layout.split);
            if (next === null) return;
            e.preventDefault();
            layout.setSplit(next);
          }}
        />

        <div className="sql-results" aria-busy={pending}>
          <Panel>
            {result ? (
              <>
                {error && !pending && (
                  <p className="m-0 mb-3 text-[13px]" style={{ color: 'var(--text-muted)' }}>
                    These are still the results of the last query that worked.
                  </p>
                )}
                <ResultsTable result={result} />
              </>
            ) : (
              <p className="m-0" style={{ color: 'var(--text-muted)' }}>
                {pending ? 'Running the query…' : 'Results appear here when you run the query.'}
              </p>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}
