import { useLocation, useNavigate } from 'react-router-dom';
import { Download } from 'lucide-react';
import { API_BASE_URL } from '@/shared/api/httpClient';
import { useProjectsList } from './useProjects';
import { parseProjectPath, projectPath } from './rules';

const NEW_PROJECT_VALUE = '__new__';

/**
 * Top-bar project picker. Switching keeps the current screen (e.g. from
 * /p/a/pipelines to /p/b/pipelines); the project slug lives in the URL, so
 * refresh, deep links and the live-log WebSocket all keep working.
 */
export function ProjectSwitcher() {
  const { data: projects } = useProjectsList();
  const { pathname } = useLocation();
  const navigate = useNavigate();

  const list = projects ?? [];
  const orgNames = [...new Set(list.map((p) => p.orgName))];
  const grouped = orgNames.length > 1;
  const parsed = parseProjectPath(pathname);
  const currentSlug = parsed?.slug ?? '';
  const subpath = parsed?.subpath ?? '';

  return (
    <div className="flex min-w-0 items-center gap-1">
      <select
          aria-label="Project"
          title="Switch project"
          className="os-field w-full min-w-0 cursor-pointer font-medium sm:w-auto sm:max-w-[220px]"
          value={currentSlug}
          onChange={(e) => {
            const next = e.target.value;
            if (next === NEW_PROJECT_VALUE) navigate('/projects/new');
            else if (next) navigate(projectPath(next, subpath));
          }}
        >
          {!currentSlug && (
            <option value="" disabled>
              Select a project
            </option>
          )}
          {grouped
            ? orgNames.map((org) => (
                <optgroup key={org} label={org}>
                  {list
                    .filter((p) => p.orgName === org)
                    .map((p) => (
                      <option key={p.id} value={p.slug}>
                        {p.name}
                      </option>
                    ))}
                </optgroup>
              ))
            : list.map((p) => (
                <option key={p.id} value={p.slug}>
                  {p.name}
                </option>
              ))}
          <option value={NEW_PROJECT_VALUE}>+ New project…</option>
        </select>
      {currentSlug && (
        <a
          href={`${API_BASE_URL}/api/projects/${encodeURIComponent(currentSlug)}/export`}
          download
          title="Export this project's definition (URL datasets, rules, pipelines) as a file"
          aria-label="Export project"
          className="os-icon-btn"
        >
          <Download size={16} strokeWidth={1.75} aria-hidden="true" />
        </a>
      )}
    </div>
  );
}
