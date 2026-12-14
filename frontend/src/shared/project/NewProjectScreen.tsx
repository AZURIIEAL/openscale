import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Panel } from '@/shared/design-system/Panel';
import { RunButton } from '@/shared/design-system/RunButton';
import { useCreateFromSample, useCreateProject, useImportProject, useSamples } from './useProjects';
import { isValidSlug, projectPath, slugify } from './rules';
import { useAuthStatus } from '@/shared/auth/useAuth';
import { allowed } from '@/shared/auth/rules';

const inputClass = 'os-well rounded-lg px-3 py-2 text-[13px] w-full';
const inputStyle = { background: 'transparent', border: 'none', color: 'var(--text-body)', outline: 'none' } as const;

/** /projects/new -- also where `/` lands when no project exists yet. */
export function NewProjectScreen() {
  const navigate = useNavigate();
  const create = useCreateProject();
  const importer = useImportProject();
  const samples = useSamples();
  const fromSample = useCreateFromSample();
  const [fileError, setFileError] = useState('');
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [description, setDescription] = useState('');
  const { data: auth } = useAuthStatus();
  const orgs = (auth?.orgs ?? []).filter((o) => allowed(o.role, 'create_project'));
  const [pickedOrg, setPickedOrg] = useState('');
  const orgId = pickedOrg || orgs[0]?.id || '';

  const effectiveSlug = slugTouched ? slug : slugify(name);
  const slugOk = isValidSlug(effectiveSlug);

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim() || !slugOk || !orgId) return;
    create.mutate(
      { orgId, name: name.trim(), slug: effectiveSlug, description: description.trim() || undefined },
      { onSuccess: (project) => navigate(projectPath(project.slug), { replace: true }) },
    );
  }

  // A project file (an export, or samples/nyc_taxi/project.json). Name and
  // slug typed above win over the file's, so a file can be imported twice.
  async function onImport(file: File) {
    setFileError('');
    let bundle: { project?: Record<string, unknown> };
    try {
      bundle = JSON.parse(await file.text());
    } catch {
      setFileError(`${file.name} is not a JSON project file.`);
      return;
    }
    const project = { ...bundle.project };
    if (name.trim()) Object.assign(project, { name: name.trim(), slug: effectiveSlug });
    if (description.trim()) project.description = description.trim();
    importer.mutate({ orgId, bundle: { ...bundle, project } }, { onSuccess: (p) => navigate(projectPath(p.slug), { replace: true }) });
  }
  if (auth && orgs.length === 0) {
    return (
      <Panel className="mx-auto flex max-w-lg flex-col gap-2 p-6">
        <h2 className="m-0 text-lg" style={{ color: 'var(--text-heading)' }}>
          No projects yet
        </h2>
        <p className="m-0 text-sm" style={{ color: 'var(--text-muted)' }}>
          {auth.orgs.length === 0
            ? 'You don’t belong to any organization. Ask an admin for an invitation.'
            : 'Your role doesn’t allow creating projects. Ask an admin of your organization to create one or to make you an editor.'}
        </p>
      </Panel>
    );
  }

  function onSample(key: string) {
    const overrides = name.trim() ? { name: name.trim(), slug: effectiveSlug } : {};
    fromSample.mutate({ orgId, sample: key, ...overrides }, { onSuccess: (p) => navigate(projectPath(p.slug), { replace: true }) });
  }
  const sampleError = fromSample.error?.message.replace(/^\w+ \S+ failed: \d+ /, '') ?? '';

  const importError = fileError || (importer.error?.message.replace(/^\w+ \S+ failed: \d+ /, '') ?? '');

  return (
    <Panel className="mx-auto flex max-w-lg flex-col gap-4 p-6">
      <div>
        <span className="os-font-mono text-[11px] uppercase tracking-[0.1em]" style={{ color: 'var(--text-subtle)' }}>
          Projects
        </span>
        <h2 className="m-0 mt-1 text-lg" style={{ color: 'var(--text-heading)' }}>
          Create a project
        </h2>
        <p className="m-0 mt-1 text-sm" style={{ color: 'var(--text-muted)' }}>
          A project holds its own datasets, runs, queries and dashboards. Pick a short name; the URL slug is derived from it.
        </p>
      </div>

      <form className="flex flex-col gap-3" onSubmit={onSubmit}>
        {orgs.length > 1 && (
          <label className="flex flex-col gap-1">
            <span className="os-font-mono text-[10.5px] uppercase tracking-[0.06em]" style={{ color: 'var(--text-subtle)' }}>
              Organization
            </span>
            <select className={inputClass} style={inputStyle} value={orgId} onChange={(e) => setPickedOrg(e.target.value)}>
              {orgs.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="flex flex-col gap-1">
          <span className="os-font-mono text-[10.5px] uppercase tracking-[0.06em]" style={{ color: 'var(--text-subtle)' }}>
            Name
          </span>
          <input className={inputClass} style={inputStyle} value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} autoFocus />
        </label>

        <label className="flex flex-col gap-1">
          <span className="os-font-mono text-[10.5px] uppercase tracking-[0.06em]" style={{ color: 'var(--text-subtle)' }}>
            Slug
          </span>
          <input
            className={`${inputClass} os-font-mono`}
            style={inputStyle}
            value={effectiveSlug}
            onChange={(e) => {
              setSlugTouched(true);
              setSlug(e.target.value);
            }}
            maxLength={48}
            spellCheck={false}
          />
          <span className="text-[12px]" style={{ color: slugOk || !effectiveSlug ? 'var(--text-muted)' : 'var(--danger)' }}>
            {effectiveSlug ? `/p/${effectiveSlug}` : 'lowercase letters, digits and hyphens'}
            {!slugOk && effectiveSlug ? ' — lowercase letters, digits and single hyphens only' : ''}
          </span>
        </label>

        <label className="flex flex-col gap-1">
          <span className="os-font-mono text-[10.5px] uppercase tracking-[0.06em]" style={{ color: 'var(--text-subtle)' }}>
            Description (optional)
          </span>
          <textarea className={inputClass} style={{ ...inputStyle, resize: 'vertical' }} rows={2} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} />
        </label>

        {create.isError && (
          <p className="m-0 text-[13px]" style={{ color: 'var(--danger)' }}>
            {create.error instanceof Error ? create.error.message : 'Could not create the project.'}
          </p>
        )}

        <div className="flex items-center gap-3">
          <RunButton type="submit" disabled={create.isPending || !name.trim() || !slugOk}>
            {create.isPending ? 'Creating…' : 'Create project'}
          </RunButton>
          <button type="button" className="text-[13px] underline" style={{ color: 'var(--text-muted)', background: 'none', border: 'none', cursor: 'pointer' }} onClick={() => navigate(-1)}>
            Cancel
          </button>
        </div>
      </form>

      {(samples.data?.length ?? 0) > 0 && (
        <div className="flex flex-col gap-2 border-t pt-4" style={{ borderColor: 'var(--border-subtle)' }}>
          <span className="os-font-mono text-[10.5px] uppercase tracking-[0.06em]" style={{ color: 'var(--text-subtle)' }}>
            Or start from a sample
          </span>
          <p className="m-0 text-[12.5px]" style={{ color: 'var(--text-muted)' }}>
            Public data with quality rules, a pipeline and a dashboard ready to run. A name typed above replaces the sample’s.
          </p>
          {samples.data!.map((s) => (
            <div key={s.key} className="os-well flex items-start justify-between gap-3 rounded-xl px-4 py-3">
              <div className="min-w-0">
                <div className="text-[13.5px] font-semibold" style={{ color: 'var(--text-heading)' }}>
                  {s.name}
                </div>
                <div className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
                  {s.description}
                </div>
                <div className="os-font-mono mt-1 text-[10.5px] uppercase tracking-[0.06em]" style={{ color: 'var(--text-subtle)' }}>
                  {s.datasets} dataset{s.datasets === 1 ? '' : 's'} · {s.pipelines} pipeline{s.pipelines === 1 ? '' : 's'} · {s.queries} charts
                </div>
              </div>
              <button
                type="button"
                className="flex-none text-[12.5px] font-semibold"
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--brand)', whiteSpace: 'nowrap' }}
                disabled={fromSample.isPending || !orgId}
                onClick={() => onSample(s.key)}
              >
                {fromSample.isPending && fromSample.variables?.sample === s.key ? 'Creating…' : 'Use this →'}
              </button>
            </div>
          ))}
          {sampleError && (
            <p className="m-0 text-[13px]" style={{ color: 'var(--danger)' }}>
              {sampleError.includes('already exists') ? `${sampleError}. Type a different name above and try again.` : sampleError}
            </p>
          )}
        </div>
      )}

      <div className="flex flex-col gap-1 border-t pt-4" style={{ borderColor: 'var(--border-subtle)' }}>
        <label className="flex flex-wrap items-center gap-3 text-[13px]" style={{ color: 'var(--text-muted)' }}>
          <span>Or import a project file (an export from another install):</span>
          <input
            type="file"
            accept=".json,application/json"
            aria-label="Import a project file"
            disabled={importer.isPending}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void onImport(file);
            }}
          />
        </label>
        {importer.isPending && <span className="text-[12px]" style={{ color: 'var(--text-muted)' }}>Importing…</span>}
        {importError && (
          <p className="m-0 text-[13px]" style={{ color: 'var(--danger)' }}>
            {importError}
          </p>
        )}
      </div>
    </Panel>
  );
}
