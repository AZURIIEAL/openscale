import { Link, Outlet } from 'react-router-dom';
import { Panel } from '@/shared/design-system/Panel';
import { Spinner } from '@/shared/design-system/Spinner';
import { useCurrentProject } from './useCurrentProject';

/**
 * Route element for `/p/:projectSlug`. Resolves the slug once for the
 * whole subtree and renders an honest not-found state for a slug that
 * doesn't exist (a stale bookmark, an archived project) instead of letting
 * every screen fail its first fetch with a 404. The key starts every screen
 * afresh in another project, so nothing of the last one stays on it.
 */
export function ProjectLayout() {
  const { slug, project, isLoading, notFound, can } = useCurrentProject();

  if (isLoading) {
    return (
      <div className="flex items-center gap-2 p-6 text-sm" style={{ color: 'var(--text-muted)' }}>
        <Spinner /> Loading project…
      </div>
    );
  }

  if (notFound) {
    return (
      <Panel className="flex flex-col items-start gap-2 p-6">
        <span className="os-label" style={{ color: 'var(--text-subtle)' }}>
          Project not found
        </span>
        <h2 className="m-0 text-lg" style={{ color: 'var(--text-heading)' }}>
          No project is called “{slug}”
        </h2>
        <p className="m-0 max-w-md text-sm" style={{ color: 'var(--text-muted)' }}>
          It may have been archived or renamed, or you may not be a member of its organization. Pick another project from the switcher, or{' '}
          <Link to="/projects/new">create a new one</Link>.
        </p>
      </Panel>
    );
  }

  if (!can('write')) {
    return (
      <div className="flex flex-col gap-4">
        <div className="os-well rounded-xl px-4 py-2.5 text-[13px]" role="note" style={{ color: 'var(--text-muted)' }}>
          <strong style={{ color: 'var(--text-heading)' }}>View only.</strong> You can browse {project?.name ?? 'this project'}, query its data and
          see its dashboards. To change things, ask an admin of {project?.orgName ?? 'the organization'} to make you an editor.
        </div>
        <Outlet key={slug} />
      </div>
    );
  }
  return <Outlet key={slug} />;
}
