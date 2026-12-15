/** Each project's notebooks live in their own folder of the notebook
 * server; the shipped examples stay at its root. */
export function projectNotebookDir(slug: string): string {
  return `projects/${slug}`;
}

/** The path for a new notebook named `name` in `dir`, or why it can't be. */
export function newNotebookPath(dir: string, name: string, taken: string[] = []): { path: string } | { error: string } {
  const trimmed = name.trim();
  if (!trimmed) return { error: 'Give the notebook a name.' };
  if (/[/\\]/.test(trimmed) || trimmed.startsWith('.')) return { error: 'Names can’t contain slashes or start with a dot.' };
  const file = trimmed.endsWith('.ipynb') ? trimmed : `${trimmed}.ipynb`;
  if (taken.includes(file)) return { error: `There’s already a notebook called ${file.replace(/\.ipynb$/, '')}.` };
  return { path: `${dir}/${file}` };
}

/** One item of the notebook server's contents listing. */
export interface ContentsItem {
  name: string;
  path: string;
  type: string;
  last_modified: string;
}

export interface NotebookEntry {
  name: string;
  path: string;
  modified: string;
}

/** The notebooks in a folder listing, newest first. */
export function notebookEntries(items: ContentsItem[]): NotebookEntry[] {
  return items
    .filter((i) => i.type === 'notebook')
    .sort((a, b) => b.last_modified.localeCompare(a.last_modified))
    .map((i) => ({ name: i.name.replace(/\.ipynb$/, ''), path: i.path, modified: i.last_modified }));
}
