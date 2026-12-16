import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { BookOpen, ChevronRight, Database, FileCode2, FilePlus2, Folder, FolderOpen, FolderPlus, Pencil, Plus, Trash2, X } from 'lucide-react';
import { Panel } from '@/shared/design-system/Panel';
import { RunButton } from '@/shared/design-system/RunButton';
import { useSession } from '@/shared/auth/useAuth';
import { useCurrentProject } from '@/shared/project/useCurrentProject';
import { useDatasets } from '@/domains/datasets/application/useDatasets';
import { useNotebookFiles, useNotebookList } from '../application/useNotebookList';
import { datasetSnippet, newNotebookPath } from '../domain/rules';
import {
  ancestorFolders,
  deleteOrder,
  moveTarget,
  namesIn,
  newFolderPath,
  notebookToReopen,
  notebooksNewestFirst,
  rebasePath,
  type Folder as FolderNode,
  type Notebook,
  type TreeNode,
} from '../domain/tree';
import { NotebookEditor, type EditorControls } from './NotebookEditor';
import './notebook.css';

const headingClass = 'os-font-mono m-0 text-[11px] font-semibold uppercase tracking-[0.08em]';
const dirOf = (path: string) => path.split('/').slice(0, -1).join('/');
const baseOf = (path: string) => path.split('/').pop() ?? path;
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
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [creating, setCreating] = useState<{ dir: string; kind: 'notebook' | 'folder' } | null>(null);
  const [notice, setNotice] = useState('');
  const [rootOpen, setRootOpen] = useState(true);

  const open = (path?: string) =>
    setParams(
      (p) => {
        if (path) p.set('notebook', path);
        else p.delete('notebook');
        return p;
      },
      { replace: false },
    );

  const root = list.data?.dir ?? '';
  const tree = useMemo(() => list.data?.tree ?? [], [list.data]);
  const taken = (dir: string) => namesIn(tree, root, dir);
  const expand = (...dirs: string[]) => setExpanded((s) => new Set([...s, ...dirs]));
  const toggle = (dir: string) =>
    setExpanded((s) => {
      const next = new Set(s);
      if (!next.delete(dir)) next.add(dir);
      return next;
    });

  // Show where the open notebook is.
  useEffect(() => {
    if (root && current) expand(...ancestorFolders(root, current));
  }, [root, current]);

  // Coming back to Notebooks reopens the notebook that was open.
  const lastKey = `openscale.notebooks.last.${slug}`;
  useEffect(() => {
    if (current) localStorage.setItem(lastKey, current);
  }, [current, lastKey]);
  useEffect(() => {
    if (!list.isSuccess) return;
    const again = notebookToReopen(current, localStorage.getItem(lastKey), tree);
    if (again) setParams((p) => (p.set('notebook', again), p), { replace: true });
  }, [list.isSuccess]); // eslint-disable-line react-hooks/exhaustive-deps

  const create = async (dir: string, name: string): Promise<string | undefined> => {
    const result = newNotebookPath(dir, name, taken(dir));
    if ('error' in result) return result.error;
    try {
      await files.create.mutateAsync(result.path);
    } catch (e) {
      return e instanceof Error ? e.message : 'Couldn’t make the notebook.';
    }
    expand(dir);
    open(result.path);
  };

  const mkdir = async (dir: string, name: string): Promise<string | undefined> => {
    const result = newFolderPath(dir, name, taken(dir));
    if ('error' in result) return result.error;
    try {
      await files.mkdir.mutateAsync(result.path);
    } catch (e) {
      return e instanceof Error ? e.message : 'Couldn’t make the folder.';
    }
    expand(dir, result.path);
  };

  /** Renames or moves `from` to `to`, keeping the open notebook open. */
  const relocate = async (from: string, to: string): Promise<string | undefined> => {
    const moved = current !== undefined && rebasePath(current, from, to) !== current;
    if (moved) await editor.current?.flush();
    try {
      await files.rename.mutateAsync({ from, to });
    } catch (e) {
      return e instanceof Error ? e.message : 'Couldn’t move it.';
    }
    setExpanded((s) => new Set([...s].map((d) => rebasePath(d, from, to))));
    if (moved) open(rebasePath(current!, from, to));
  };

  const rename = async (node: TreeNode, name: string): Promise<string | undefined> => {
    const parent = dirOf(node.path);
    const others = taken(parent).filter((n) => n !== baseOf(node.path));
    const result = node.kind === 'notebook' ? newNotebookPath(parent, name, others) : newFolderPath(parent, name, others);
    if ('error' in result) return result.error;
    if (result.path === node.path) return;
    return relocate(node.path, result.path);
  };

  const drop = async (from: string, toDir: string) => {
    const target = moveTarget(from, toDir, taken(toDir));
    if (!target) return;
    if ('error' in target) return setNotice(target.error);
    const problem = await relocate(from, target.path);
    if (problem) setNotice(problem);
    else expand(toDir);
  };

  const remove = async (node: TreeNode) => {
    if (current && rebasePath(current, node.path, '\0') !== current) {
      editor.current?.discard();
      open(undefined);
    }
    try {
      await files.remove.mutateAsync(deleteOrder(node));
    } catch (e) {
      setNotice(e instanceof Error ? e.message : 'Couldn’t delete it.');
    }
  };

  const tools: TreeTools = {
    current,
    expanded,
    creating,
    open,
    toggle,
    startCreate: (dir, kind) => (expand(dir), setRootOpen(true), setNotice(''), setCreating({ dir, kind })),
    finishCreate: async (name) => {
      if (!creating) return;
      const problem = await (creating.kind === 'notebook' ? create(creating.dir, name) : mkdir(creating.dir, name));
      if (!problem) setCreating(null);
      return problem;
    },
    cancelCreate: () => setCreating(null),
    rename,
    remove,
    drop,
  };

  return (
    <div className="grid gap-4" style={{ gridTemplateColumns: 'minmax(220px, 270px) minmax(0, 1fr)', height: 'calc(100vh - 130px)' }}>
      <Panel className="flex min-h-0 flex-col gap-5 overflow-y-auto p-4">
        <DropZone onDrop={(from) => void drop(from, root)} className="flex flex-col gap-1.5 rounded-lg">
          <div className="flex items-center justify-between">
            <h3 className={headingClass} style={{ color: 'var(--text-subtle)' }}>
              Explorer
            </h3>
            <span className="flex gap-0.5">
              <button type="button" className="nb-tool" title="New notebook" aria-label="New notebook" disabled={!list.isSuccess} onClick={() => tools.startCreate(root, 'notebook')}>
                <FilePlus2 size={14} />
              </button>
              <button type="button" className="nb-tool" title="New folder" aria-label="New folder" disabled={!list.isSuccess} onClick={() => tools.startCreate(root, 'folder')}>
                <FolderPlus size={14} />
              </button>
            </span>
          </div>
          {list.isSuccess && (
            <div
              className="flex items-center gap-1.5 rounded-lg py-1.5 pr-1.5"
              style={{ ...indent(0), cursor: 'pointer' }}
              onClick={() => setRootOpen((o) => !o)}
              title={`${slug}: this project’s notebooks`}
            >
              <ChevronRight size={12} style={{ color: 'var(--text-subtle)', flex: '0 0 auto', transform: rootOpen ? 'rotate(90deg)' : undefined, transition: 'transform .12s' }} />
              {rootOpen ? <FolderOpen size={14} style={{ color: 'var(--brand)', flex: '0 0 auto' }} /> : <Folder size={14} style={{ color: 'var(--brand)', flex: '0 0 auto' }} />}
              <span className="flex-1 truncate text-[13px] font-semibold" style={{ color: 'var(--text-heading)' }}>
                {slug}
              </span>
            </div>
          )}
          {list.isError && (
            <span className="text-[12.5px]" style={{ color: 'var(--danger)' }}>
              The notebook server isn’t responding. Check openscale-jupyter on Infrastructure.
            </span>
          )}
          {rootOpen && list.isSuccess && tree.length === 0 && !creating && (
            <span className="text-[12px]" style={{ color: 'var(--text-subtle)', paddingLeft: 10 + 14 + 20 }}>
              Empty. Make a notebook or a folder.
            </span>
          )}
          {rootOpen && <TreeRows nodes={tree} dir={root} depth={1} tools={tools} />}
          {notice && (
            <span className="flex items-start justify-between gap-2 text-[12px]" style={{ color: 'var(--danger)' }}>
              {notice}
              <button type="button" className="nb-tool" aria-label="Dismiss" onClick={() => setNotice('')} style={{ height: 18, minWidth: 18, padding: 0 }}>
                <X size={12} />
              </button>
            </span>
          )}
        </DropZone>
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
      </Panel>

      <Panel className="relative min-h-0 overflow-hidden p-0">
        {current ? (
          <NotebookEditor
            key={current}
            path={current}
            projectSlug={slug}
            title={nameOf(current)}
            register={register}
            onRename={(to) => rename({ kind: 'notebook', name: nameOf(current), path: current, modified: '' }, to)}
          />
        ) : (
          <Welcome root={root} recent={notebooksNewestFirst(tree).slice(0, 5)} onOpen={open} onCreate={() => void create(root, untitledName(taken(root)))} ready={list.isSuccess} />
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

interface TreeTools {
  current?: string;
  expanded: Set<string>;
  creating: { dir: string; kind: 'notebook' | 'folder' } | null;
  open: (path: string) => void;
  toggle: (dir: string) => void;
  startCreate: (dir: string, kind: 'notebook' | 'folder') => void;
  finishCreate: (name: string) => Promise<string | undefined>;
  cancelCreate: () => void;
  rename: (node: TreeNode, name: string) => Promise<string | undefined>;
  remove: (node: TreeNode) => Promise<void>;
  drop: (from: string, toDir: string) => Promise<void>;
}

const DRAG_TYPE = 'application/x-openscale-notebook-path';
const indent = (depth: number) => ({ paddingLeft: 10 + depth * 14 });

/** Accepts a dragged notebook or folder; highlighted while one is over it. */
function DropZone({ onDrop, className, style, children }: { onDrop: (from: string) => void; className?: string; style?: React.CSSProperties; children: React.ReactNode }) {
  const [over, setOver] = useState(false);
  return (
    <div
      className={className}
      style={{ ...style, outline: over ? '1.5px dashed var(--brand)' : undefined, outlineOffset: -1 }}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = 'move';
        setOver(true);
      }}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setOver(false)}
      onDrop={(e) => {
        const from = e.dataTransfer.getData(DRAG_TYPE);
        setOver(false);
        if (!from) return;
        e.preventDefault();
        e.stopPropagation();
        onDrop(from);
      }}
    >
      {children}
    </div>
  );
}

function TreeRows({ nodes, dir, depth, tools }: { nodes: TreeNode[]; dir: string; depth: number; tools: TreeTools }) {
  const creatingHere = tools.creating?.dir === dir ? tools.creating : null;
  const folders = nodes.filter((n) => n.kind === 'folder');
  const notebooks = nodes.filter((n) => n.kind === 'notebook');
  return (
    <>
      {creatingHere?.kind === 'folder' && <NameInput depth={depth} icon={<Folder size={14} />} placeholder="New folder name" onSubmit={tools.finishCreate} onCancel={tools.cancelCreate} />}
      {folders.map((n) => (
        <FolderRow key={n.path} node={n as FolderNode} depth={depth} tools={tools} />
      ))}
      {creatingHere?.kind === 'notebook' && <NameInput depth={depth} icon={<FileCode2 size={14} />} placeholder="New notebook name" onSubmit={tools.finishCreate} onCancel={tools.cancelCreate} />}
      {notebooks.map((n) => (
        <TreeRow key={n.path} node={n} depth={depth} tools={tools} />
      ))}
    </>
  );
}

function FolderRow({ node, depth, tools }: { node: FolderNode; depth: number; tools: TreeTools }) {
  const open = tools.expanded.has(node.path);
  return (
    <DropZone onDrop={(from) => void tools.drop(from, node.path)} className="flex flex-col gap-0.5 rounded-lg">
      <TreeRow node={node} depth={depth} tools={tools} open={open} />
      {open && (
        <>
          <TreeRows nodes={node.children} dir={node.path} depth={depth + 1} tools={tools} />
          {node.children.length === 0 && tools.creating?.dir !== node.path && (
            <span className="py-0.5 text-[11.5px]" style={{ color: 'var(--text-subtle)', paddingLeft: 10 + (depth + 1) * 14 + 20 }}>
              Empty
            </span>
          )}
        </>
      )}
    </DropZone>
  );
}

function countNotebooks(node: TreeNode): number {
  return node.kind === 'notebook' ? 1 : node.children.reduce((n, c) => n + countNotebooks(c), 0);
}

function TreeRow({ node, depth, tools, open }: { node: TreeNode; depth: number; tools: TreeTools; open?: boolean }) {
  const [mode, setMode] = useState<'view' | 'rename' | 'confirm'>('view');
  const active = node.path === tools.current;
  const isFolder = node.kind === 'folder';

  if (mode === 'rename') {
    return (
      <NameInput
        depth={depth}
        icon={isFolder ? <Folder size={14} /> : <FileCode2 size={14} />}
        initial={node.name}
        placeholder="New name"
        onSubmit={async (name) => {
          const problem = await tools.rename(node, name);
          if (!problem) setMode('view');
          return problem;
        }}
        onCancel={() => setMode('view')}
      />
    );
  }

  const inside = isFolder ? countNotebooks(node) : 0;
  return (
    <div
      className="group flex items-center gap-1.5 rounded-lg py-1.5 pr-1.5"
      style={{ ...indent(depth), background: active ? 'var(--nb-accent-soft)' : undefined, cursor: 'pointer' }}
      draggable={mode === 'view'}
      onDragStart={(e) => {
        e.dataTransfer.setData(DRAG_TYPE, node.path);
        e.dataTransfer.effectAllowed = 'move';
      }}
      onClick={() => mode === 'view' && (isFolder ? tools.toggle(node.path) : tools.open(node.path))}
      onMouseLeave={() => mode === 'confirm' && setMode('view')}
      title={node.name}
    >
      {isFolder ? (
        <>
          <ChevronRight size={12} style={{ color: 'var(--text-subtle)', flex: '0 0 auto', transform: open ? 'rotate(90deg)' : undefined, transition: 'transform .12s' }} />
          {open ? <FolderOpen size={14} style={{ color: 'var(--text-subtle)', flex: '0 0 auto' }} /> : <Folder size={14} style={{ color: 'var(--text-subtle)', flex: '0 0 auto' }} />}
        </>
      ) : (
        <FileCode2 size={14} style={{ color: active ? 'var(--brand)' : 'var(--text-subtle)', flex: '0 0 auto', marginLeft: 18 }} />
      )}
      {mode === 'confirm' ? (
        <span className="flex flex-1 items-center justify-between gap-1 text-[12px]" style={{ color: 'var(--danger)' }}>
          {inside > 0 ? `Delete with ${inside} notebook${inside === 1 ? '' : 's'}?` : 'Delete?'}
          <span className="flex gap-1">
            <button type="button" className="nb-tool nb-tool-danger" style={{ color: 'var(--danger)' }} onClick={(e) => (e.stopPropagation(), void tools.remove(node))}>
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
            {node.name}
          </span>
          <span className="hidden gap-0.5 group-hover:flex">
            {isFolder && (
              <>
                <button type="button" className="nb-tool" aria-label={`New notebook in ${node.name}`} title="New notebook here" onClick={(e) => (e.stopPropagation(), tools.startCreate(node.path, 'notebook'))}>
                  <FilePlus2 size={12} />
                </button>
                <button type="button" className="nb-tool" aria-label={`New folder in ${node.name}`} title="New folder here" onClick={(e) => (e.stopPropagation(), tools.startCreate(node.path, 'folder'))}>
                  <FolderPlus size={12} />
                </button>
              </>
            )}
            <button type="button" className="nb-tool" aria-label={`Rename ${node.name}`} title="Rename" onClick={(e) => (e.stopPropagation(), setMode('rename'))}>
              <Pencil size={12} />
            </button>
            <button type="button" className="nb-tool nb-tool-danger" aria-label={`Delete ${node.name}`} title="Delete" onClick={(e) => (e.stopPropagation(), setMode('confirm'))}>
              <Trash2 size={12} />
            </button>
          </span>
        </>
      )}
    </div>
  );
}

/** An inline name field in the tree, for new files and folders and renames. */
function NameInput({
  depth,
  icon,
  initial = '',
  placeholder,
  onSubmit,
  onCancel,
}: {
  depth: number;
  icon: React.ReactNode;
  initial?: string;
  placeholder: string;
  onSubmit: (name: string) => Promise<string | undefined>;
  onCancel: () => void;
}) {
  const [name, setName] = useState(initial);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="flex flex-col gap-1"
      style={{ paddingLeft: 10 + depth * 14 + 18 }}
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        const problem = await onSubmit(name);
        setBusy(false);
        setError(problem ?? '');
      }}
    >
      <span className="flex items-center gap-1.5" style={{ color: 'var(--text-subtle)' }}>
        {icon}
        <input
          autoFocus
          value={name}
          disabled={busy}
          onChange={(e) => (setName(e.target.value), setError(''))}
          onFocus={(e) => e.target.select()}
          onKeyDown={(e) => e.key === 'Escape' && onCancel()}
          onBlur={() => !name.trim() && onCancel()}
          placeholder={placeholder}
          aria-label={placeholder}
          className="os-well min-w-0 flex-1 rounded-lg px-2 py-1 text-[12.5px]"
          style={{ border: 'none', outline: '1.5px solid var(--brand)', background: 'transparent', color: 'var(--text-body)' }}
        />
      </span>
      {error && <span className="text-[11.5px]" style={{ color: 'var(--danger)' }}>{error}</span>}
    </form>
  );
}

function Welcome({ root, recent, onOpen, onCreate, ready }: { root: string; recent: Notebook[]; onOpen: (path: string) => void; onCreate: () => void; ready: boolean }) {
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
          Mix code, results and notes in one place. Notebooks are kept in this project, in folders if you like, and saved as you type. Each keeps its own Python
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
              <span className="flex-1 truncate">
                {n.name}
                {dirOf(n.path) !== root && (
                  <span className="ml-1.5 text-[11.5px]" style={{ color: 'var(--text-subtle)' }}>
                    {dirOf(n.path).slice(root.length + 1)}
                  </span>
                )}
              </span>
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
