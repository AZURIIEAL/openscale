import { ChartColumn, SquareTerminal, Table2 } from 'lucide-react';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { apiErrorMessage } from '@/shared/auth/rules';
import { IconButton } from '@/shared/design-system/IconButton';
import { Empty, Loading, Notice } from '@/shared/design-system/Notice';
import { Panel } from '@/shared/design-system/Panel';
import { projectPath } from '@/shared/project/rules';
import { useCurrentProject } from '@/shared/project/useCurrentProject';
import { ResultsTable } from '@/domains/sql-editor/ui/ResultsTable';
import { useSavedQueries } from '@/domains/sql-editor/application/useSavedQueries';
import { useQueryTarget } from '@/domains/sql-editor/application/useQueryTarget';
import { httpQueryGateway } from '@/domains/sql-editor/infrastructure/httpQueryGateway';
import { formatCellValue, isLabelColumn, isQueryError } from '@/domains/sql-editor/domain/rules';
import type { SavedQuery } from '@/domains/sql-editor/domain/entities';
import { chartNotes, chartPoints, formatCount } from '../domain/rules';
import { ChartPanel } from './ChartPanel';
import type { ChartPoint } from './charts/ChartFrame';
import { BarChart } from './charts/BarChart';
import { HorizontalBarChart } from './charts/HorizontalBarChart';
import { TrendChart } from './charts/TrendChart';

/**
 * A project's dashboard: one tile per saved query with a chart, each run
 * through the project's query endpoint when the screen opens. Saving a
 * query with a chart in the SQL Editor is how a tile is added.
 */
export function SavedQueriesDashboard() {
  const saved = useSavedQueries();
  const { slug } = useCurrentProject();
  const tiles = (saved.data ?? []).filter((q) => q.chart);

  const editor = projectPath(slug, 'sql-editor');

  if (saved.isError) return <Notice>Couldn’t load the saved queries. Is the control-plane running?</Notice>;
  if (saved.isPending) return <Loading>Loading charts…</Loading>;
  if (tiles.length === 0) {
    return (
      <Panel>
        <Empty
          title="No charts yet"
          action={
            <Link className="os-run-btn" to={editor}>
              Open the SQL Editor
            </Link>
          }
        >
          Run a query, choose Save, pick a chart and save it. It shows up here.
        </Empty>
      </Panel>
    );
  }
  // Numbers first, as a headline row, then the charts.
  const numbers = tiles.filter((q) => q.chart?.type === 'number');
  const charts = tiles.filter((q) => q.chart?.type !== 'number');
  return (
    <div className="tiles">
      {numbers.length > 0 && (
        <div className="tiles-numbers">
          {numbers.map((q) => (
            <Tile key={q.id} query={q} editor={editor} />
          ))}
        </div>
      )}
      {charts.length > 0 && (
        <div className="tiles tiles-charts">
          {charts.map((q) => (
            <Tile key={q.id} query={q} editor={editor} />
          ))}
        </div>
      )}
      <p className="m-0 text-[13px]" style={{ color: 'var(--text-muted)' }}>
        Each chart is a saved query. Add or change one in the{' '}
        <Link className="os-link" to={editor}>
          SQL Editor
        </Link>
        . Drag across a chart to zoom in.
      </p>
    </div>
  );
}

function Tile({ query, editor }: { query: SavedQuery; editor: string }) {
  const target = useQueryTarget();
  const navigate = useNavigate();
  const [table, setTable] = useState(false);
  const chart = query.chart!;
  const run = useQuery({
    queryKey: ['dashboards', target.projectSlug, 'tile', query.name, query.sql],
    queryFn: () => httpQueryGateway.runQuery(target, query.sql),
    staleTime: 60_000,
  });
  const title = query.name.replace(/_/g, ' ');

  let points: ChartPoint[] = [];
  let problem = run.isError ? apiErrorMessage(run.error) : run.data && isQueryError(run.data) ? run.data.error : undefined;
  if (!problem && run.data && !isQueryError(run.data)) {
    try {
      points = chartPoints(run.data, chart);
    } catch (e) {
      problem = (e as Error).message;
    }
  }
  const openInEditor = (
    <IconButton label={`Open ${title} in the SQL Editor`} onClick={() => navigate(editor, { state: { savedQuery: query } })}>
      <SquareTerminal size={17} strokeWidth={1.75} aria-hidden="true" />
    </IconButton>
  );

  if (chart.type === 'number') {
    return (
      <Panel size="sm" className="flex min-w-0 items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="os-label m-0">{title}</h2>
          {problem ? (
            <Notice>{problem}</Notice>
          ) : run.isPending ? (
            <Loading>Running…</Loading>
          ) : (
            <p
              className="os-tabular-nums m-0 mt-1 truncate font-semibold"
              style={{ fontSize: 26, lineHeight: 1.2, letterSpacing: '-0.02em', color: 'var(--text-heading)' }}
              title={points[0] && formatCellValue(points[0].value, chart.y)}
            >
              {points[0] && isLabelColumn(chart.y) ? formatCellValue(points[0].value, chart.y) : formatCount(points[0]?.value)}
            </p>
          )}
        </div>
        <div className="-mr-2 -mt-1">{openInEditor}</div>
      </Panel>
    );
  }

  const notes = run.data && !isQueryError(run.data) && !problem ? chartNotes(run.data, chart.y, points.length) : [];
  const few = points.length < (chart.type === 'line' ? 2 : 1);
  return (
    <ChartPanel
      title={title}
      actions={
        <>
          <IconButton label={table ? `Show ${title} as a chart` : `Show ${title} as a table`} disabled={few} onClick={() => setTable(!table)}>
            {table ? <ChartColumn size={17} strokeWidth={1.75} aria-hidden="true" /> : <Table2 size={17} strokeWidth={1.75} aria-hidden="true" />}
          </IconButton>
          {openInEditor}
        </>
      }
    >
      {problem ? (
        <Notice>{problem}</Notice>
      ) : run.isPending ? (
        <Loading>Running…</Loading>
      ) : few ? (
        <p className="m-0" style={{ color: 'var(--text-muted)' }}>
          {chart.type === 'line' ? 'A line needs at least two rows with a number in them.' : 'The query returned no numbers to draw.'}
        </p>
      ) : table && run.data && !isQueryError(run.data) ? (
        <ResultsTable result={run.data} maxHeight={260} />
      ) : chart.type === 'line' ? (
        <TrendChart points={points} name={title} format={formatCount} />
      ) : chart.type === 'bar' ? (
        <BarChart points={points} name={title} format={formatCount} />
      ) : (
        <HorizontalBarChart points={points} format={formatCount} />
      )}
      {!table &&
        notes.map((note) => (
          <p key={note} className="m-0 mt-3 text-[13px]" style={{ color: 'var(--text-muted)' }}>
            {note}
          </p>
        ))}
    </ChartPanel>
  );
}
