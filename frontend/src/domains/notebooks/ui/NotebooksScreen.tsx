import { useCallback, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { BookOpen, Database, FileCode2, Pencil, Plus, Trash2 } from 'lucide-react';
import { Panel } from '@/shared/design-system/Panel';
import { RunButton } from '@/shared/design-system/RunButton';
import { useSession } from '@/shared/auth/useAuth';
import { useCurrentProject } from '@/shared/project/useCurrentProject';
import { useDatasets } from '@/domains/datasets/application/useDatasets';
import { useNotebookFiles, useNotebookList } from '../application/useNotebookList';
import { datasetSnippet, newNotebookPath, type NotebookEntry } from '../domain/rules';
import { NotebookEditor, type EditorControls } from './NotebookEditor';
import './notebook.css';

const headingClass = 'os-font-mono m-0 text-[11px] font-semibold uppercase tracking-[0.08em]';
const dirOf = (path: string) => path.split('/').slice(0, -1).join('/');
const nameOf = (path: string) => (path.split('/').pop() ?? path).replace(/\.ipynb$/, '');

/**
 * Notebooks: OpenScale's own notebook editor. Jupyter only stores the files
 * and runs the code (its REST and kernel APIs under /jupyter/api); every
 * pixel here is the console's.
 *
 * Notebooks run arbitrary code next to every project's data, so the gateway
 * lets only instance admins reach Jupyter (/api/auth/check?resource=jupyter).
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
          Notebooks run code with access to every project on this install, so only the people who administer it can open them. Use the
          SQL Editor to explore this project’s data.
        </p>
      </Panel>
    );
  }
  return <NotebookWorkspace />;
}

function NotebookWorkspace() {
  const { slug } = useCurrentProject();
  const list = useNotebookList(slug);
  const datasets = useDatasets();
  const files = useNotebookFiles(slug);
  const [params, setParams] = useSearchParams();
  const current = params.get('notebook') ?? undefined;
  const editor = useRef<EditorControls | null>(null);
  const register = useCallback((c: EditorControls | null) => (editor.current = c), []);

  const open = (path?: string) =>
    setParams(
      (p) => {
        if (path) p.set('notebook', path);
        else p.delete('notebook');
        return p;
      },
      { replace: false },
    );

  const dir = list.data?.dir ?? '';
  const own = list.data?.own ?? [];
  const takenIn = (folder: string) => [...own, ...(list.data?.examples ?? [])].filter((n) => dirOf(n.path) === folder).map((n) => `${n.name}.ipynb`);

  const create = async (name: string): Promise<string | undefined> => {
    const result = newNotebookPath(dir, name, takenIn(dir));
    if ('error' in result) return result.error;
    await files.create.mutateAsync(result.path);
    open(result.path);
  };

  const rename = async (from: string, name: string): Promise<string | undefined> => {
    const folder = dirOf(from);
    const result = newNotebookPath(folder || '.', name, takenIn(folder));
    if ('error' in result) return result.error;
    const to = folder ? result.path : result.path.replace(/^\.\//, '');
    if (from === current) await editor.current?.flush();
    try {
      await files.rename.mutateAsync({ from, to });
    } catch (e) {
      return e instanceof Error ? e.message : 'Couldn’t rename it.';
    }
    if (from === current) open(to);
  };

  const remove = async (path: string) => {
    if (path === current) {
      editor.current?.discard();
      open(undefined);
    }
    await files.remove.mutateAsync(path);
  };

  return (
    <div className="grid gap-4" style={{ gridTemplateColumns: 'minmax(220px, 250px) minmax(0, 1fr)', height: 'calc(100vh - 130px)' }}>
      <Panel className="flex min-h-0 flex-col gap-5 overflow-y-auto p-4">
        <Section title="This project">
          {list.isError && (
            <span className="text-[12.5px]" style={{ color: 'var(--danger)' }}>
              The notebook server isn’t responding. Check openscale-jupyter on Infrastructure.
            </span>
          )}
          {list.isSuccess && own.length === 0 && (
            <span className="text-[12.5px]" style={{ color: 'var(--text-muted)' }}>
              No notebooks yet.
            </span>
          )}
          {own.map((n) => (
            <NotebookItem key={n.path} entry={n} active={n.path === current} onOpen={() => open(n.path)} onRename={(to) => rename(n.path, to)} onDelete={() => remove(n.path)} />
          ))}
          <NewNotebook disabled={!list.isSuccess} onCreate={create} />
        </Section>
        {(datasets.data?.length ?? 0) > 0 && (
          <Section title="Datasets">
            {datasets.data!.map((d) => {
              const ready = d.status === 'ready';
              const usable = ready && !!current;
              return (
                <button
                  key={d.id}
                  type="button"
                  disabled={!usable}
                  onClick={() => editor.current?.insertCode(datasetSnippet(d.name))}
                  title={!ready ? `${d.name} is ${d.status}` : current ? `Add a cell that loads ${d.name}` : 'Open a notebook first'}
                  className="nb-dataset flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-left"
                  style={{ border: 'none', background: 'transparent', cursor: usable ? 'pointer' : 'default', opacity: ready ? 1 : 0.5 }}
                >
                  <Database size={14} style={{ color: 'var(--text-subtle)', flex: '0 0 auto' }} />
                  <span className="flex-1 truncate text-[13px]" style={{ color: 'var(--text-body)' }}>
                    {d.name}
                  </span>
                  {usable && (
                    <span className="nb-dataset-add text-[11px] font-semibold" style={{ color: 'var(--brand)' }}>
                      + Insert
                    </span>
                  )}
                </button>
              );
            })}
            <span className="px-2.5 text-[11.5px]" style={{ color: 'var(--text-subtle)' }}>
              {current ? 'Click one to load it into the notebook.' : 'Open a notebook to load one.'}
            </span>
          </Section>
        )}
        {(list.data?.examples.length ?? 0) > 0 && (
          <Section title="Examples">
            {list.data!.examples.map((n) => (
              <NotebookItem key={n.path} entry={n} active={n.path === current} onOpen={() => open(n.path)} />
            ))}
          </Section>
        )}
      </Panel>

      <Panel className="relative min-h-0 overflow-hidden p-0">
        {current ? (
          <NotebookEditor key={current} path={current} projectSlug={slug} title={nameOf(current)} register={register} onRename={(to) => rename(current, to)} />
        ) : (
          <Welcome recent={own.slice(0, 4)} onOpen={open} onCreate={() => void create(untitledName(takenIn(dir)))} ready={list.isSuccess} />
        )}
      </Panel>
    </div>
  );
}

function untitledName(taken: string[]): string {
  for (let i = 1; ; i++) {
    const name = i === 1 ? 'Untitled' : `Untitled ${i}`;
    if (!taken.includes(`${name}.ipynb`)) return name;
  }
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <h3 className={headingClass} style={{ color: 'var(--text-subtle)' }}>
        {title}
      </h3>
      {children}
    </div>
  );
}

function NotebookItem({
  entry,
  active,
  onOpen,
  onRename,
  onDelete,
}: {
  entry: NotebookEntry;
  active: boolean;
  onOpen: () => void;
  onRename?: (to: string) => Promise<string | undefined>;
  onDelete?: () => Promise<void>;
}) {
  const [mode, setMode] = useState<'view' | 'rename' | 'confirm'>('view');
  const [name, setName] = useState(entry.name);
  const [error, setError] = useState('');

  if (mode === 'rename' && onRename) {
    return (
      <form
        className="flex flex-col gap-1"
        onSubmit={async (e) => {
          e.preventDefault();
          const problem = await onRename(name);
          if (problem) setError(problem);
          else setMode('view');
        }}
      >
        <input
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Escape' && setMode('view')}
          onBlur={() => !error && setMode('view')}
          aria-label="New name"
          className="os-well rounded-lg px-2.5 py-1.5 text-[12.5px]"
          style={{ border: 'none', outline: '1.5px solid var(--brand)', background: 'transparent', color: 'var(--text-body)' }}
        />
        {error && <span className="text-[11.5px]" style={{ color: 'var(--danger)' }}>{error}</span>}
      </form>
    );
  }

  return (
    <div
      className="group flex items-center gap-2 rounded-lg px-2.5 py-1.5"
      style={{ background: active ? 'var(--nb-accent-soft)' : undefined, cursor: 'pointer' }}
      onClick={() => mode === 'view' && onOpen()}
      onMouseLeave={() => mode === 'confirm' && setMode('view')}
    >
      <FileCode2 size={14} style={{ color: active ? 'var(--brand)' : 'var(--text-subtle)', flex: '0 0 auto' }} />
      {mode === 'confirm' ? (
        <span className="flex flex-1 items-center justify-between gap-1 text-[12px]" style={{ color: 'var(--danger)' }}>
          Delete?
          <span className="flex gap-1">
            <button type="button" className="nb-tool nb-tool-danger" style={{ color: 'var(--danger)' }} onClick={(e) => (e.stopPropagation(), void onDelete?.())}>
              Delete
            </button>
            <button type="button" className="nb-tool" onClick={(e) => (e.stopPropagation(), setMode('view'))}>
              Keep
            </button>
          </span>
        </span>
      ) : (
        <>
          <span className="flex-1 truncate text-[13px]" style={{ color: active ? 'var(--text-heading)' : 'var(--text-body)', fontWeight: active ? 600 : 400 }}>
            {entry.name}
          </span>
          {onRename && (
            <span className="hidden gap-0.5 group-hover:flex">
              <button type="button" className="nb-tool" aria-label={`Rename ${entry.name}`} title="Rename" onClick={(e) => (e.stopPropagation(), setName(entry.name), setError(''), setMode('rename'))}>
                <Pencil size={12} />
              </button>
              <button type="button" className="nb-tool nb-tool-danger" aria-label={`Delete ${entry.name}`} title="Delete" onClick={(e) => (e.stopPropagation(), setMode('confirm'))}>
                <Trash2 size={12} />
              </button>
            </span>
          )}
        </>
      )}
    </div>
  );
}

function NewNotebook({ disabled, onCreate }: { disabled: boolean; onCreate: (name: string) => Promise<string | undefined> }) {
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  return (
    <form
      className="mt-1 flex flex-col gap-1.5"
      onSubmit={async (e) => {
        e.preventDefault();
        const problem = await onCreate(name);
        setError(problem ?? '');
        if (!problem) setName('');
      }}
    >
      <div className="flex gap-1.5">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="New notebook…"
          aria-label="New notebook name"
          disabled={disabled}
          className="os-well min-w-0 flex-1 rounded-lg px-2.5 py-1.5 text-[12.5px]"
          style={{ border: 'none', outline: 'none', background: 'transparent', color: 'var(--text-body)' }}
        />
        <button type="submit" className="nb-pill" disabled={disabled || !name.trim()} aria-label="Create notebook" style={{ height: 30 }}>
          <Plus size={14} />
        </button>
      </div>
      {error && <span className="text-[12px]" style={{ color: 'var(--danger)' }}>{error}</span>}
    </form>
  );
}

function Welcome({ recent, onOpen, onCreate, ready }: { recent: NotebookEntry[]; onOpen: (path: string) => void; onCreate: () => void; ready: boolean }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-6 p-8 text-center">
      <span className="inline-flex h-14 w-14 items-center justify-center rounded-2xl" style={{ background: 'var(--nb-accent-soft)', color: 'var(--brand)' }}>
        <BookOpen size={26} />
      </span>
      <div className="flex max-w-md flex-col gap-2">
        <h2 className="m-0 text-xl font-bold" style={{ color: 'var(--text-heading)', letterSpacing: '-0.015em' }}>
          Explore with Python
        </h2>
        <p className="m-0 text-[13.5px]" style={{ color: 'var(--text-muted)' }}>
          Mix code, results and notes in one place. Notebooks are saved in this project’s folder as you type, and each keeps its own Python
          session.
        </p>
      </div>
      <RunButton onClick={onCreate} disabled={!ready}>
        <Plus size={15} /> New notebook
      </RunButton>
      {recent.length > 0 && (
        <div className="flex w-full max-w-sm flex-col gap-1.5">
          <span className="os-font-mono text-[11px] uppercase tracking-[0.08em]" style={{ color: 'var(--text-subtle)' }}>
            Recent
          </span>
          {recent.map((n) => (
            <button
              key={n.path}
              type="button"
              onClick={() => onOpen(n.path)}
              className="os-well flex items-center gap-2 rounded-lg px-3 py-2 text-left text-[13px]"
              style={{ border: 'none', cursor: 'pointer', color: 'var(--text-body)' }}
            >
              <FileCode2 size={14} style={{ color: 'var(--text-subtle)' }} />
              <span className="flex-1 truncate">{n.name}</span>
              <span className="text-[11px]" style={{ color: 'var(--text-subtle)' }}>
                {new Date(n.modified).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
