import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/shared/design-system/Button';
import { Field } from '@/shared/design-system/Field';
import { Empty, Notice } from '@/shared/design-system/Notice';
import { Panel } from '@/shared/design-system/Panel';
import { PanelHeader } from '@/shared/design-system/PanelHeader';
import { RunButton } from '@/shared/design-system/RunButton';
import { useCreateFromSample, useCreateProject, useImportProject, useSamples } from './useProjects';
import { isValidSlug, projectPath, slugify } from './rules';
import { useAuthStatus } from '@/shared/auth/useAuth';
import { allowed, apiErrorMessage } from '@/shared/auth/rules';

const inputClass = 'os-field w-full';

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
  // slug typed in the form win over the file's, so a file can be imported twice.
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
      <Panel className="max-w-2xl p-5">
        <Empty title="No projects yet">
          {auth.orgs.length === 0
            ? 'You don’t belong to any organization. Ask an admin for an invitation.'
            : 'Your role doesn’t allow creating projects. Ask an admin of your organization to create one or to make you an editor.'}
        </Empty>
      </Panel>
    );
  }

  function onSample(key: string) {
    const overrides = name.trim() ? { name: name.trim(), slug: effectiveSlug } : {};
    fromSample.mutate({ orgId, sample: key, ...overrides }, { onSuccess: (p) => navigate(projectPath(p.slug), { replace: true }) });
  }
  const sampleError = fromSample.error ? apiErrorMessage(fromSample.error) : '';
  const importError = fileError || (importer.error ? apiErrorMessage(importer.error) : '');
  const hasSamples = (samples.data?.length ?? 0) > 0;

  return (
    <div className="grid max-w-6xl grid-cols-1 items-start gap-5 lg:grid-cols-2">
      <Panel className="flex flex-col gap-5 p-5">
        <PanelHeader
          title="Create a project"
          intro="A project holds its own datasets, runs, queries and dashboards. Pick a short name; the URL slug is derived from it."
        />
        <form className="flex flex-col gap-4" onSubmit={onSubmit}>
          {orgs.length > 1 && (
            <Field label="Organization">
              <select className={inputClass} value={orgId} onChange={(e) => setPickedOrg(e.target.value)}>
                {orgs.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            </Field>
          )}
          <Field label="Name">
            <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} autoFocus />
          </Field>
          <Field
            label="Slug"
            hint={effectiveSlug ? `The project’s address: /p/${effectiveSlug}` : 'Lowercase letters, digits and hyphens.'}
            error={effectiveSlug && !slugOk ? 'Use lowercase letters, digits and single hyphens only.' : null}
          >
            <input
              className={`${inputClass} os-font-mono`}
              value={effectiveSlug}
              onChange={(e) => {
                setSlugTouched(true);
                setSlug(e.target.value);
              }}
              maxLength={48}
              spellCheck={false}
            />
          </Field>
          <Field label="Description (optional)">
            <textarea className={`${inputClass} resize-y`} rows={2} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={500} />
          </Field>
          {create.isError && <Notice>{apiErrorMessage(create.error)}</Notice>}
          <div className="flex flex-wrap items-center gap-2">
            <RunButton type="submit" disabled={create.isPending || !name.trim() || !slugOk}>
              {create.isPending ? 'Creating…' : 'Create project'}
            </RunButton>
            <Button onClick={() => navigate(-1)}>Cancel</Button>
          </div>
        </form>
      </Panel>

      <div className="flex min-w-0 flex-col gap-5">
        {hasSamples && (
          <Panel className="flex flex-col gap-3 p-5">
            <PanelHeader
              title="Start from a sample"
              intro="Public data with quality rules, a pipeline and a dashboard ready to run. A name typed in the form replaces the sample’s."
            />
            <ul className="m-0 flex list-none flex-col p-0">
              {samples.data!.map((s) => (
                <li key={s.key} className="flex items-start justify-between gap-4 py-3" style={{ borderTop: '1px solid var(--border-subtle)' }}>
                  <div className="min-w-0">
                    <h3 className="m-0 text-[14px] font-semibold" style={{ color: 'var(--text-heading)' }}>
                      {s.name}
                    </h3>
                    <p className="m-0 text-[13px]">{s.description}</p>
                    <p className="m-0 mt-1 text-[12px]" style={{ color: 'var(--text-muted)' }}>
                      {count(s.datasets, 'dataset')}, {count(s.pipelines, 'pipeline')}, {count(s.queries, 'chart')}
                    </p>
                  </div>
                  <Button size="sm" className="flex-none" aria-label={`Use the sample ${s.name}`} disabled={fromSample.isPending || !orgId} onClick={() => onSample(s.key)}>
                    {fromSample.isPending && fromSample.variables?.sample === s.key ? 'Creating…' : 'Use this'}
                  </Button>
                </li>
              ))}
            </ul>
            {sampleError && (
              <Notice>{sampleError.includes('already exists') ? `${sampleError}. Type a different name in the form and try again.` : sampleError}</Notice>
            )}
          </Panel>
        )}

        <Panel className="flex flex-col items-start gap-3 p-5">
          <PanelHeader title="Import a project file" intro="An export from another install. A name typed in the form replaces the file’s." />
          <label className="os-btn os-file">
            {importer.isPending ? 'Importing…' : 'Choose a file'}
            <input
              className="sr-only"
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
          {importError && <Notice>{importError}</Notice>}
        </Panel>
      </div>
    </div>
  );
}

function count(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? '' : 's'}`;
}
