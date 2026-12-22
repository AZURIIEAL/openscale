import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ChevronRight, Database, FileCode2, FilePlus2, Folder, FolderOpen, FolderPlus, Pencil, Plus, Trash2, X } from 'lucide-react';
import { Button } from '@/shared/design-system/Button';
import { Panel } from '@/shared/design-system/Panel';
import { Empty, Notice } from '@/shared/design-system/Notice';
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
  const { slug } = useCurrentProject();
  if (!user.isInstanceAdmin) {
    return (
      <Panel className="max-w-2xl p-5">
        <h2 className="os-heading m-0">Notebooks are for instance admins</h2>
        <p className="m-0 mt-1" style={{ color: 'var(--text-muted)' }}>
          Notebooks run code with access to every project on this install, so only the people who administer it can open them. You can
          explore this project’s data in the{' '}
          <Link className="os-link" to={`/p/${slug}/sql-editor`}>
            SQL Editor
          </Link>
          .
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
  // Only matters on a narrow screen, where the files sit above the notebook.
  const [filesOpen, setFilesOpen] = useState(!current);

  const open = (path?: string) => {
    setFilesOpen(!path);
    setParams(
      (p) => {
        if (path) p.set('notebook', path);
        else p.delete('notebook');
        return p;
      },
      { replace: false },
    );
  };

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
    startCreate: (dir, kind) => (expand(dir), setRootOpen(true), setFilesOpen(true), setNotice(''), setCreating({ dir, kind })),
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
    <div className="nb">
      <Panel className="nb-side p-3" data-open={filesOpen}>
        <DropZone onDrop={(from) => void drop(from, root)} className="flex flex-col gap-0.5">
          <div className="flex items-center gap-1 pl-2">
            <h2 className="os-heading m-0 flex-1">Files</h2>
            <button type="button" className="nb-tool" title="New notebook" aria-label="New notebook" disabled={!list.isSuccess} onClick={() => tools.startCreate(root, 'notebook')}>
              <FilePlus2 size={16} strokeWidth={1.75} />
            </button>
            <button type="button" className="nb-tool" title="New folder" aria-label="New folder" disabled={!list.isSuccess} onClick={() => tools.startCreate(root, 'folder')}>
              <FolderPlus size={16} strokeWidth={1.75} />
            </button>
            <button type="button" className="nb-tool nb-side-toggle" aria-expanded={filesOpen} onClick={() => setFilesOpen((o) => !o)}>
              {filesOpen ? 'Hide' : 'Show'}
            </button>
          </div>
          <div className="nb-side-body mt-2 flex flex-col gap-0.5">
            {list.isSuccess && (
              <div className="nb-row">
                <button type="button" className="nb-row-name" style={indent(0)} aria-expanded={rootOpen} onClick={() => setRootOpen((o) => !o)} title={`${slug}: this project’s notebooks`}>
                  <Chevron open={rootOpen} />
                  <FolderIcon open={rootOpen} />
                  <span className="truncate font-semibold">{slug}</span>
                </button>
              </div>
            )}
            {list.isError && <Notice>The notebook server isn’t responding. Check openscale-jupyter on Infrastructure.</Notice>}
            {rootOpen && list.isSuccess && tree.length === 0 && !creating && (
              <span className="nb-note" style={{ paddingLeft: 44 }}>
                Empty. Make a notebook or a folder.
              </span>
            )}
            {rootOpen && <TreeRows nodes={tree} dir={root} depth={1} tools={tools} />}
            {notice && (
              <div className="flex items-start justify-between gap-2">
                <Notice>{notice}</Notice>
                <button type="button" className="nb-tool" aria-label="Dismiss" onClick={() => setNotice('')}>
                  <X size={14} />
                </button>
              </div>
            )}
          </div>
        </DropZone>
        {(datasets.data?.length ?? 0) > 0 && (
          <div className="nb-side-body mt-5">
            <h2 className="os-heading m-0 pl-2">Datasets</h2>
            <p className="nb-note m-0 mb-1.5 mt-0.5 pl-2">{current ? 'Click one to load it into the notebook.' : 'Open a notebook to load one.'}</p>
            <ul className="os-list">
              {datasets.data!.map((d) => {
                const ready = d.status === 'ready';
                return (
                  <li key={d.id}>
                    <button
                      type="button"
                      disabled={!ready || !current}
                      onClick={() => editor.current?.insertCode(datasetSnippet(d.name))}
                      title={!ready ? `${d.name} is ${d.status}` : current ? `Add a cell that loads ${d.name}` : 'Open a notebook first'}
                      className="os-list-item nb-dataset"
                      style={{ opacity: ready ? 1 : 0.5 }}
                    >
                      <Database size={16} strokeWidth={1.75} aria-hidden="true" />
                      <span className="flex-1 truncate">{d.name}</span>
                      {ready && current && <Plus className="nb-dataset-add" size={16} strokeWidth={1.75} aria-hidden="true" />}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </Panel>

      <Panel className="nb-main p-0">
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

function Chevron({ open }: { open?: boolean }) {
  return <ChevronRight className="nb-chevron" data-open={open} size={14} strokeWidth={1.75} aria-hidden="true" />;
}

function FolderIcon({ open }: { open?: boolean }) {
  const Icon = open ? FolderOpen : Folder;
  return <Icon size={16} strokeWidth={1.75} aria-hidden="true" />;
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
const indent = (depth: number) => ({ paddingLeft: 8 + depth * 14 });

/** Accepts a dragged notebook or folder; highlighted while one is over it. */
function DropZone({ onDrop, className, style, children }: { onDrop: (from: string) => void; className?: string; style?: React.CSSProperties; children: React.ReactNode }) {
  const [over, setOver] = useState(false);
  return (
    <div
      className={className}
      style={{ ...style, outline: over ? '1px dashed var(--brand)' : undefined, borderRadius: 'var(--radius-control)' }}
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
      {creatingHere?.kind === 'folder' && <NameInput depth={depth} icon={<Folder size={16} strokeWidth={1.75} />} placeholder="New folder name" onSubmit={tools.finishCreate} onCancel={tools.cancelCreate} />}
      {folders.map((n) => (
        <FolderRow key={n.path} node={n as FolderNode} depth={depth} tools={tools} />
      ))}
      {creatingHere?.kind === 'notebook' && <NameInput depth={depth} icon={<FileCode2 size={16} strokeWidth={1.75} />} placeholder="New notebook name" onSubmit={tools.finishCreate} onCancel={tools.cancelCreate} />}
      {notebooks.map((n) => (
        <TreeRow key={n.path} node={n} depth={depth} tools={tools} />
      ))}
    </>
  );
}

function FolderRow({ node, depth, tools }: { node: FolderNode; depth: number; tools: TreeTools }) {
  const open = tools.expanded.has(node.path);
  return (
    <DropZone onDrop={(from) => void tools.drop(from, node.path)} className="flex flex-col gap-0.5">
      <TreeRow node={node} depth={depth} tools={tools} open={open} />
      {open && (
        <>
          <TreeRows nodes={node.children} dir={node.path} depth={depth + 1} tools={tools} />
          {node.children.length === 0 && tools.creating?.dir !== node.path && (
            <span className="nb-note" style={{ paddingLeft: 30 + (depth + 1) * 14 }}>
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
        icon={isFolder ? <Folder size={16} strokeWidth={1.75} /> : <FileCode2 size={16} strokeWidth={1.75} />}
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

  if (mode === 'confirm') {
    const inside = isFolder ? countNotebooks(node) : 0;
    return (
      <div className="flex flex-col gap-2 rounded-lg py-2 pr-2" role="group" aria-label={`Delete ${node.name}`} style={{ ...indent(depth), background: 'var(--danger-tint)' }}>
        <span className="text-[13px]" style={{ color: 'var(--text-heading)' }}>
          Delete {node.name}
          {inside > 0 && ` and ${inside} notebook${inside === 1 ? '' : 's'} in it`}?
        </span>
        <span className="flex gap-2">
          <Button size="sm" danger onClick={() => void tools.remove(node)}>
            Delete
          </Button>
          <Button size="sm" autoFocus onClick={() => setMode('view')}>
            Keep
          </Button>
        </span>
      </div>
    );
  }

  return (
    <div
      className="nb-row"
      data-active={active}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(DRAG_TYPE, node.path);
        e.dataTransfer.effectAllowed = 'move';
      }}
    >
      <button
        type="button"
        className="nb-row-name"
        style={indent(depth)}
        aria-expanded={isFolder ? !!open : undefined}
        aria-current={active || undefined}
        onClick={() => (isFolder ? tools.toggle(node.path) : tools.open(node.path))}
        title={node.name}
      >
        {isFolder ? (
          <>
            <Chevron open={open} />
            <FolderIcon open={open} />
          </>
        ) : (
          <FileCode2 className="ml-5" size={16} strokeWidth={1.75} aria-hidden="true" />
        )}
        <span className="truncate">{node.name}</span>
      </button>
      <span className="nb-row-actions">
        {isFolder && (
          <>
            <button type="button" className="nb-tool" aria-label={`New notebook in ${node.name}`} title="New notebook here" onClick={() => tools.startCreate(node.path, 'notebook')}>
              <FilePlus2 size={14} />
            </button>
            <button type="button" className="nb-tool" aria-label={`New folder in ${node.name}`} title="New folder here" onClick={() => tools.startCreate(node.path, 'folder')}>
              <FolderPlus size={14} />
            </button>
          </>
        )}
        <button type="button" className="nb-tool" aria-label={`Rename ${node.name}`} title="Rename" onClick={() => setMode('rename')}>
          <Pencil size={14} />
        </button>
        <button type="button" className="nb-tool nb-tool-danger" aria-label={`Delete ${node.name}`} title="Delete" onClick={() => setMode('confirm')}>
          <Trash2 size={14} />
        </button>
      </span>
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
      style={{ paddingLeft: 8 + depth * 14 + 20 }}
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
          className="os-field os-field-sm min-w-0 flex-1"
        />
      </span>
      {error && <span role="alert" className="text-[12px]" style={{ color: 'var(--danger)' }}>{error}</span>}
    </form>
  );
}

function Welcome({ root, recent, onOpen, onCreate, ready }: { root: string; recent: Notebook[]; onOpen: (path: string) => void; onCreate: () => void; ready: boolean }) {
  return (
    <div className="p-5">
      <Empty
        title="Explore with Python"
        action={
          <RunButton onClick={onCreate} disabled={!ready}>
            <Plus size={16} strokeWidth={1.75} aria-hidden="true" /> New notebook
          </RunButton>
        }
      >
        Mix code, results and notes in one place. Notebooks are kept in this project, in folders if you like, and saved as you type. Each
        keeps its own Python session.
      </Empty>
      {recent.length > 0 && (
        <div className="mt-6 max-w-xl">
          <h2 className="os-heading m-0 mb-2">Recent</h2>
          <ul className="os-list -mx-2.5">
            {recent.map((n) => (
              <li key={n.path}>
                <button type="button" onClick={() => onOpen(n.path)} className="os-list-item nb-dataset">
                  <FileCode2 size={16} strokeWidth={1.75} aria-hidden="true" />
                  <span className="flex-1 truncate">
                    {n.name}
                    {dirOf(n.path) !== root && <span className="nb-note ml-2">{dirOf(n.path).slice(root.length + 1)}</span>}
                  </span>
                  <span className="nb-note">{new Date(n.modified).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
