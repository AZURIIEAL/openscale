import { Panel } from '@/shared/design-system/Panel';
import { jupyterUrl } from '../config';
import { useSession } from '@/shared/auth/useAuth';

/**
 * Real, but thin: JupyterLab itself (a new docker-compose service) does
 * all the actual notebook work -- this screen is just an iframe pointed at
 * it, filling the page. JupyterLab's own file browser (visible inside the
 * iframe) is what the user picks a notebook from -- no separate OpenScale
 * sidebar duplicating that list. The 3 notebooks are copies of
 * etl-exposure's own (physically copied into notebooks/, not mounted from
 * etl-exposure/ -- the platform never references that directory).
 *
 * Jupyter runs arbitrary code next to every project's data, so the gateway
 * lets only instance admins through (/api/auth/check?resource=jupyter).
 */
export function NotebooksScreen() {
  const { user } = useSession();
  if (!user.isInstanceAdmin) {
    return (
      <Panel className="flex max-w-xl flex-col gap-2 p-6">
        <h2 className="m-0 text-lg" style={{ color: 'var(--text-heading)' }}>
          Notebooks are for instance admins
        </h2>
        <p className="m-0 text-sm" style={{ color: 'var(--text-muted)' }}>
          JupyterLab runs code with access to every project on this install, so only the people who administer it can open it.
          Use the SQL Editor to explore this project’s data.
        </p>
      </Panel>
    );
  }
  return (
    <Panel className="overflow-hidden p-2" style={{ height: 'calc(100vh - 130px)' }}>
      <iframe src={jupyterUrl()} title="Jupyter" className="h-full w-full rounded-[14px] border-0" />
    </Panel>
  );
}
