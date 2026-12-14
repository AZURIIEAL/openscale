import { Link } from 'react-router-dom';
import { Panel } from '@/shared/design-system/Panel';
import { Toggle } from '@/shared/design-system/Toggle';
import { aiAccessAllowed, withAiAccess } from './rules';
import { useCurrentProject } from './useCurrentProject';
import { useUpdateProject } from './useProjects';

/** Whether AI assistants connected over MCP may read this project. Project
 * admins switch it; everyone else sees where it stands. */
export function AiAccessPanel() {
  const { project, can } = useCurrentProject();
  const update = useUpdateProject();
  if (!project) return null;
  const allowed = aiAccessAllowed(project);

  return (
    <Panel className="flex items-center justify-between gap-4 p-5">
      <div className="flex flex-col gap-1">
        <span className="text-sm font-medium" style={{ color: 'var(--text-heading)' }}>
          AI assistants {allowed ? 'can read this project' : 'are kept out of this project'}
        </span>
        <span className="text-[12.5px]" style={{ color: 'var(--text-muted)' }}>
          An assistant connected with someone’s token (see <Link to="/account">Account</Link>) reads only what that person can, and never
          changes anything.
          {update.isError && ' Saving failed; try again.'}
        </span>
      </div>
      {can('admin_project') && (
        <Toggle
          checked={allowed}
          label="Let AI assistants read this project"
          onChange={(next) => update.mutate({ slug: project.slug, patch: { aiSettings: withAiAccess(project.aiSettings ?? {}, next) } })}
        />
      )}
    </Panel>
  );
}
