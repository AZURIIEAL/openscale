import type { ContentsItem } from './rules';

/** A project's notebook folder as a tree: folders and notebooks only. */
export type TreeNode =
  | { kind: 'folder'; name: string; path: string; children: TreeNode[] }
  | { kind: 'notebook'; name: string; path: string; modified: string };

type Folder = Extract<TreeNode, { kind: 'folder' }>;
type Notebook = Extract<TreeNode, { kind: 'notebook' }>;

const byName = (a: TreeNode, b: TreeNode) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });
const parentOf = (path: string) => path.split('/').slice(0, -1).join('/');
const baseName = (path: string) => path.split('/').pop() ?? path;

/** The tree under `root`, from each folder's listing (keyed by its path).
 * Hidden entries (.ipynb_checkpoints) and non-notebook files are left out. */
export function buildTree(root: string, listings: Record<string, ContentsItem[]>): TreeNode[] {
  const items = (listings[root] ?? []).filter((i) => !i.name.startsWith('.'));
  const folders: TreeNode[] = items
    .filter((i) => i.type === 'directory')
    .map((i) => ({ kind: 'folder' as const, name: i.name, path: i.path, children: buildTree(i.path, listings) }))
    .sort(byName);
  const notebooks: TreeNode[] = items
    .filter((i) => i.type === 'notebook')
    .map((i) => ({ kind: 'notebook' as const, name: i.name.replace(/\.ipynb$/, ''), path: i.path, modified: i.last_modified }))
    .sort(byName);
  return [...folders, ...notebooks];
}

function children(tree: TreeNode[], root: string, dir: string): TreeNode[] | undefined {
  if (dir === root) return tree;
  for (const n of tree) {
    if (n.kind !== 'folder') continue;
    if (n.path === dir) return n.children;
    if (dir.startsWith(`${n.path}/`)) return children(n.children, root, dir);
  }
  return undefined;
}

/** The file names taken in `dir` (notebooks with their extension). */
export function namesIn(tree: TreeNode[], root: string, dir: string): string[] {
  return (children(tree, root, dir) ?? []).map((n) => (n.kind === 'notebook' ? `${n.name}.ipynb` : n.name));
}

/** Every notebook in the tree, most recently changed first. */
export function notebooksNewestFirst(tree: TreeNode[]): Notebook[] {
  const out: Notebook[] = [];
  const walk = (nodes: TreeNode[]) => nodes.forEach((n) => (n.kind === 'folder' ? walk(n.children) : out.push(n)));
  walk(tree);
  return out.sort((a, b) => b.modified.localeCompare(a.modified));
}

/** Every notebook's path inside the project folder `root`, sorted: how a
 * pipeline's notebook step names it. */
export function projectNotebookPaths(tree: TreeNode[], root: string): string[] {
  const prefix = root.endsWith('/') ? root : `${root}/`;
  return notebooksNewestFirst(tree)
    .map((n) => (n.path.startsWith(prefix) ? n.path.slice(prefix.length) : n.path))
    .sort((a, b) => a.localeCompare(b));
}

/** Paths to delete, contents before their folder (the server only deletes
 * empty folders). */
export function deleteOrder(node: TreeNode): string[] {
  if (node.kind === 'notebook') return [node.path];
  return [...node.children.flatMap(deleteOrder), node.path];
}

/** Whether `name` is in `taken`, ignoring case: on Windows and macOS disks
 * "test.ipynb" and "Test.ipynb" are one file, so writing one replaces the other. */
export function isTaken(name: string, taken: string[]): boolean {
  const n = name.toLowerCase();
  return taken.some((t) => t.toLowerCase() === n);
}

/** The notebook to reopen on coming back: the last one open, if none is
 * asked for in the address and it still exists. */
export function notebookToReopen(asked: string | undefined, last: string | null, tree: TreeNode[]): string | undefined {
  if (asked || !last) return undefined;
  return notebooksNewestFirst(tree).some((n) => n.path === last) ? last : undefined;
}

/** Why `name` can't be a file or folder name, if it can't. */
export function nameProblem(name: string): string | undefined {
  if (!name) return 'Give it a name.';
  if (/[/\\]/.test(name) || name.startsWith('.')) return 'Names can’t contain slashes or start with a dot.';
  return undefined;
}

/** The path for a new folder named `name` in `dir`, or why it can't be. */
export function newFolderPath(dir: string, name: string, taken: string[] = []): { path: string } | { error: string } {
  const trimmed = name.trim();
  const problem = nameProblem(trimmed);
  if (problem) return { error: problem };
  if (isTaken(trimmed, taken)) return { error: `There’s already something called ${trimmed} here.` };
  return { path: `${dir}/${trimmed}` };
}

/** Where `from` lands when dropped on folder `toDir` (null: it's already
 * there), or why it can't go. `taken` is what `toDir` holds. */
export function moveTarget(from: string, toDir: string, taken: string[]): { path: string } | { error: string } | null {
  if (parentOf(from) === toDir) return null;
  if (toDir === from || toDir.startsWith(`${from}/`)) return { error: 'A folder can’t go inside itself.' };
  const name = baseName(from);
  if (isTaken(name, taken)) return { error: `There’s already a ${name.replace(/\.ipynb$/, '')} in that folder.` };
  return { path: `${toDir}/${name}` };
}

/** `path` after `from` moved to `to`: the same, unless it is `from` or inside it. */
export function rebasePath(path: string, from: string, to: string): string {
  if (path === from) return to;
  return path.startsWith(`${from}/`) ? to + path.slice(from.length) : path;
}

/** The folders between `root` and `path`, outermost first. */
export function ancestorFolders(root: string, path: string): string[] {
  if (!path.startsWith(`${root}/`)) return [];
  const parts = path.slice(root.length + 1).split('/').slice(0, -1);
  return parts.map((_, i) => [root, ...parts.slice(0, i + 1)].join('/'));
}

export type { Folder, Notebook };
