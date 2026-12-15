import { describe, expect, it } from 'vitest';
import { jupyterTheme, jupyterThemeCss, newNotebookPath, notebookEntries, projectNotebookDir } from './rules';

describe('projectNotebookDir', () => {
  it('gives each project its own folder', () => {
    expect(projectNotebookDir('penguins')).toBe('projects/penguins');
  });
});

describe('newNotebookPath', () => {
  it('adds the extension and puts it in the folder', () => {
    expect(newNotebookPath('projects/p', 'Churn model')).toEqual({ path: 'projects/p/Churn model.ipynb' });
    expect(newNotebookPath('projects/p', ' eda.ipynb ')).toEqual({ path: 'projects/p/eda.ipynb' });
  });
  it('refuses names that would leave the folder or are empty', () => {
    expect(newNotebookPath('projects/p', '')).toHaveProperty('error');
    expect(newNotebookPath('projects/p', '../x')).toHaveProperty('error');
    expect(newNotebookPath('projects/p', 'a/b')).toHaveProperty('error');
    expect(newNotebookPath('projects/p', '.hidden')).toHaveProperty('error');
  });
  it('refuses a name already taken', () => {
    expect(newNotebookPath('projects/p', 'eda', ['eda.ipynb'])).toHaveProperty('error');
  });
});

describe('notebookEntries', () => {
  it('keeps notebooks only, newest first', () => {
    const entries = notebookEntries([
      { name: 'b.ipynb', path: 'p/b.ipynb', type: 'notebook', last_modified: '2026-01-01T00:00:00Z' },
      { name: 'data.csv', path: 'p/data.csv', type: 'file', last_modified: '2026-03-01T00:00:00Z' },
      { name: 'sub', path: 'p/sub', type: 'directory', last_modified: '2026-03-01T00:00:00Z' },
      { name: 'a.ipynb', path: 'p/a.ipynb', type: 'notebook', last_modified: '2026-02-01T00:00:00Z' },
    ]);
    expect(entries.map((e) => e.name)).toEqual(['a', 'b']);
    expect(entries[0].path).toBe('p/a.ipynb');
  });
});

describe('jupyterTheme', () => {
  it('follows the console', () => {
    expect(jupyterTheme(true)).toBe('JupyterLab Dark');
    expect(jupyterTheme(false)).toBe('JupyterLab Light');
  });
});

describe('jupyterThemeCss', () => {
  const tokens: Record<string, string> = {
    '--surface-card': '#ffffff',
    '--surface-sunken': '#f7f7f7',
    '--brand': '#ef5e2c',
    '--font-core': "'Plus Jakarta Sans', sans-serif",
    '--font-mono': "'JetBrains Mono', monospace",
  };
  const css = jupyterThemeCss((name) => tokens[name] ?? '');

  it('maps console tokens onto JupyterLab variables', () => {
    expect(css).toContain('--jp-layout-color0: #ffffff;');
    expect(css).toContain('--jp-cell-editor-background: #f7f7f7;');
    expect(css).toContain('--jp-brand-color1: #ef5e2c;');
    expect(css).toContain("--jp-ui-font-family: 'Plus Jakarta Sans', sans-serif;");
    expect(css).toContain("--jp-code-font-family: 'JetBrains Mono', monospace;");
  });
  it('outranks the JupyterLab theme stylesheet', () => {
    expect(css.startsWith(':root:root {')).toBe(true);
  });
  it('leaves out variables whose token is unset', () => {
    expect(css).not.toContain('--jp-border-color1:');
  });
});
