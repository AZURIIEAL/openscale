import { Panel } from '@/shared/design-system/Panel';
import { StatusPill } from '@/shared/design-system/StatusPill';
import { Link } from 'react-router-dom';
import { useCurrentProject } from '@/shared/project/useCurrentProject';
import { projectPath } from '@/shared/project/rules';
import { useJobCatalog } from '@/domains/pipelines/application/useJobCatalog';
import { formatRunRows, runTone, stateLabel } from '@/domains/pipelines/domain/rules';
import type { PipelineRunSummary } from '../domain/entities';

export function RecentRunsTable({ runs }: { runs: PipelineRunSummary[] }) {
  const { slug } = useCurrentProject();
  const { data: catalog } = useJobCatalog();
  return (
    <Panel>
      <header>
        <h2 className="os-heading m-0">Recent runs</h2>
        <p className="m-0 mt-0.5 text-[13px]" style={{ color: 'var(--text-muted)' }}>The last five jobs, pipeline steps included</p>
      </header>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[640px] border-collapse">
          <thead>
            <tr style={{ background: 'var(--surface-sunken)' }}>
              {['Job', 'Started', 'Duration', 'Status', 'Rows'].map((h) => (
                <th key={h} className="text-left" style={{ padding: '12px 14px', fontSize: 13, fontWeight: 600, color: 'var(--text-muted)' }}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {runs.map((run) => (
              <tr key={run.id}>
                <td className="px-3.5 py-3" style={{ borderTop: '1px solid var(--border-subtle)' }}>
                  <Link to={projectPath(slug, 'pipelines')} state={{ selectedRunId: run.id }} className="home-link">
                    {catalog?.find((j) => j.type === run.jobName)?.label ?? run.jobName}
                  </Link>
                </td>
                <td
                  className="os-font-mono os-tabular-nums px-3.5 py-3 text-[13px]"
                  style={{ borderTop: '1px solid var(--border-subtle)' }}
                >
                  {run.startedAt}
                </td>
                <td
                  className="os-font-mono os-tabular-nums px-3.5 py-3 text-[13px]"
                  style={{ borderTop: '1px solid var(--border-subtle)' }}
                >
                  {run.durationLabel}
                </td>
                <td className="px-3.5 py-3" style={{ borderTop: '1px solid var(--border-subtle)' }}>
                  <StatusPill status={runTone(run.state)}>{stateLabel(run.state)}</StatusPill>
                </td>
                <td
                  className="os-font-mono os-tabular-nums px-3.5 py-3 text-[13px]"
                  style={{ borderTop: '1px solid var(--border-subtle)', color: 'var(--text-muted)' }}
                >
                  {formatRunRows(run.rowsProcessed)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
