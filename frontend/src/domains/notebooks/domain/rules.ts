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

/** JupyterLab's base theme (syntax colours, icons) for the console's mode. */
export function jupyterTheme(dark: boolean): string {
  return dark ? 'JupyterLab Dark' : 'JupyterLab Light';
}

/** JupyterLab variable -> the console token it takes its value from. */
const VARIABLES: [string, string][] = [
  ['--jp-layout-color0', '--surface-card'],
  ['--jp-layout-color1', '--surface-card'],
  ['--jp-layout-color2', '--surface-sunken'],
  ['--jp-layout-color3', '--border-default'],
  ['--jp-toolbar-background', '--surface-card'],
  ['--jp-cell-editor-background', '--surface-sunken'],
  ['--jp-cell-editor-border-color', '--border-subtle'],
  ['--jp-cell-editor-active-background', '--surface-sunken'],
  ['--jp-cell-editor-active-border-color', '--brand'],
  ['--jp-rendermime-table-row-hover-background', '--surface-hover'],
  ['--jp-border-color0', '--border-strong'],
  ['--jp-border-color1', '--border-default'],
  ['--jp-border-color2', '--border-subtle'],
  ['--jp-border-color3', '--border-subtle'],
  ['--jp-toolbar-border-color', '--border-subtle'],
  ['--jp-ui-font-color0', '--text-heading'],
  ['--jp-ui-font-color1', '--text-body'],
  ['--jp-ui-font-color2', '--text-muted'],
  ['--jp-ui-font-color3', '--text-subtle'],
  ['--jp-content-font-color0', '--text-heading'],
  ['--jp-content-font-color1', '--text-body'],
  ['--jp-content-font-color2', '--text-muted'],
  ['--jp-content-font-color3', '--text-subtle'],
  ['--jp-content-link-color', '--text-link'],
  ['--jp-brand-color0', '--brand-press'],
  ['--jp-brand-color1', '--brand'],
  ['--jp-brand-color2', '--brand-hover'],
  ['--jp-brand-color3', '--brand-tint'],
  ['--jp-cell-inprompt-font-color', '--text-subtle'],
  ['--jp-cell-outprompt-font-color', '--text-subtle'],
  ['--jp-notebook-multiselected-color', '--brand-tint'],
  ['--jp-ui-font-family', '--font-core'],
  ['--jp-content-font-family', '--font-core'],
  ['--jp-code-font-family', '--font-mono'],
  ['--jp-code-font-family-default', '--font-mono'],
];

/**
 * The stylesheet that makes JupyterLab look like the rest of the console:
 * its variables take the console's current token values (`read` returns
 * one, '' when unset), so every interface style and accent carries over.
 * `:root:root` outranks the JupyterLab theme's own `:root` block.
 */
export function jupyterThemeCss(read: (token: string) => string): string {
  const lines = VARIABLES.flatMap(([variable, token]) => {
    const value = read(token).trim();
    return value ? [`  ${variable}: ${value};`] : [];
  });
  return `:root:root {\n${lines.join('\n')}\n}\n${CHROME_CSS}`;
}

/** Quiet JupyterLab's own chrome: the menu bar goes (the console is the
 * app); the notebook toolbar and cells stay. */
const CHROME_CSS = `
:root:root { --jp-private-menubar-height: 0px; }
#jp-menu-panel { display: none !important; }
body { background: var(--jp-layout-color0); }
.jp-NotebookPanel-toolbar { border-bottom: 1px solid var(--jp-border-color2); padding: 2px 12px; }
.jp-Notebook { padding-top: 12px; }
.jp-Cell .jp-InputArea-editor { border-radius: 10px; }
.jp-Notebook .jp-Cell.jp-mod-selected .jp-Collapser { background: var(--jp-brand-color1); border-radius: 2px; }
`;
