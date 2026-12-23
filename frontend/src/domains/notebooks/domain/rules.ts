/** Each project's notebooks live in their own folder of the notebook server. */
export function projectNotebookDir(slug: string): string {
  return `projects/${slug}`;
}

/** The path for a new notebook named `name` in `dir`, or why it can't be. */
export function newNotebookPath(dir: string, name: string, taken: string[] = []): { path: string } | { error: string } {
  const trimmed = name.trim();
  if (!trimmed) return { error: 'Give the notebook a name.' };
  if (/[/\\]/.test(trimmed) || trimmed.startsWith('.')) return { error: 'Names can’t contain slashes or start with a dot.' };
  const file = trimmed.endsWith('.ipynb') ? trimmed : `${trimmed}.ipynb`;
  const existing = taken.find((t) => t.toLowerCase() === file.toLowerCase());
  if (existing) {
    const shown = existing.replace(/\.ipynb$/, '');
    return { error: existing === file ? `${shown} is already here. Open it, or pick another name.` : `${shown} is already here (names ignore case). Open it, or pick another name.` };
  }
  return { path: `${dir}/${file}` };
}

/** One item of the notebook server's contents listing. */
export interface ContentsItem {
  name: string;
  path: string;
  type: string;
  last_modified: string;
}

const PYTHON_KEYWORDS = new Set(
  'False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield'.split(' '),
);

/** A Python variable name for a dataset: "Fare training-2024" -> fare_training_2024. */
export function pythonName(datasetName: string): string {
  let name = datasetName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  if (!name) return 'df';
  if (/^\d/.test(name)) name = `df_${name}`;
  if (PYTHON_KEYWORDS.has(name)) name = `${name}_df`;
  return name;
}

/** The cell the Datasets list inserts: load it, show the first rows. */
export function datasetSnippet(datasetName: string): string {
  const v = pythonName(datasetName);
  return `${v} = openscale.dataset(${JSON.stringify(datasetName)})\n${v}.head()`;
}

/** Run silently in every new kernel, at once: `openscale` then exists even
 * if the token can't be fetched, and says so itself when used. */
export function kernelImportCode(): string {
  return 'import openscale.notebook as openscale';
}

/** Run silently once the token arrives: `openscale` reads the project's data
 * as the person using the notebook. JSON strings are valid Python literals.
 * `remember` lets the same notebooks work when opened in JupyterLab itself. */
export function kernelConfigureCode(projectSlug: string, token: string): string {
  return `openscale.configure(project=${JSON.stringify(projectSlug)}, token=${JSON.stringify(token)})\nopenscale.remember()`;
}
