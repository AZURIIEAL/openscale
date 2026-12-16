import { describe, expect, it } from 'vitest';
import type { ContentsItem } from './rules';
import { ancestorFolders, buildTree, deleteOrder, isTaken, moveTarget, notebookToReopen, namesIn, newFolderPath, notebooksNewestFirst, projectNotebookPaths, rebasePath, type TreeNode } from './tree';

const nb = (path: string, modified = '2026-01-01T00:00:00Z'): ContentsItem => ({ name: path.split('/').pop()!, path, type: 'notebook', last_modified: modified });
const dir = (path: string): ContentsItem => ({ name: path.split('/').pop()!, path, type: 'directory', last_modified: '2026-01-01T00:00:00Z' });

const listings: Record<string, ContentsItem[]> = {
  'projects/p': [nb('projects/p/zeta.ipynb', '2026-03-01T00:00:00Z'), dir('projects/p/models'), nb('projects/p/Alpha.ipynb'), dir('projects/p/.ipynb_checkpoints'), { ...nb('projects/p/x.csv'), type: 'file' }, dir('projects/p/eda')],
  'projects/p/models': [nb('projects/p/models/churn.ipynb', '2026-02-01T00:00:00Z'), dir('projects/p/models/old')],
  'projects/p/models/old': [],
  'projects/p/eda': [],
};

describe('buildTree', () => {
  const tree = buildTree('projects/p', listings);

  it('nests folders, folders first, then notebooks, each by name', () => {
    expect(tree.map((n) => n.name)).toEqual(['eda', 'models', 'Alpha', 'zeta']);
    const models = tree[1] as Extract<TreeNode, { kind: 'folder' }>;
    expect(models.children.map((n) => `${n.kind}:${n.name}`)).toEqual(['folder:old', 'notebook:churn']);
  });

  it('leaves out hidden folders and files that are not notebooks', () => {
    expect(tree.some((n) => n.name.startsWith('.') || n.name === 'x.csv')).toBe(false);
  });

  it('lists every notebook, newest first', () => {
    expect(notebooksNewestFirst(tree).map((n) => n.path)).toEqual(['projects/p/zeta.ipynb', 'projects/p/models/churn.ipynb', 'projects/p/Alpha.ipynb']);
  });

  it('gives the names taken in a folder, notebooks with their extension', () => {
    expect(namesIn(tree, 'projects/p', 'projects/p')).toEqual(['eda', 'models', 'Alpha.ipynb', 'zeta.ipynb']);
    expect(namesIn(tree, 'projects/p', 'projects/p/models')).toEqual(['old', 'churn.ipynb']);
    expect(namesIn(tree, 'projects/p', 'projects/p/nope')).toEqual([]);
  });

  it("gives each notebook's path inside the project folder, by path (a pipeline step names it so)", () => {
    expect(projectNotebookPaths(tree, 'projects/p')).toEqual(['Alpha.ipynb', 'models/churn.ipynb', 'zeta.ipynb']);
  });

  it('deletes a folder bottom up: contents before the folder', () => {
    const models = tree[1];
    expect(deleteOrder(models)).toEqual(['projects/p/models/old', 'projects/p/models/churn.ipynb', 'projects/p/models']);
    expect(deleteOrder(tree[2])).toEqual(['projects/p/Alpha.ipynb']);
  });
});

describe('newFolderPath', () => {
  it('puts the folder in its parent', () => {
    expect(newFolderPath('projects/p', ' Models ')).toEqual({ path: 'projects/p/Models' });
  });
  it('refuses empty, hidden, nested or taken names', () => {
    expect(newFolderPath('projects/p', ' ')).toHaveProperty('error');
    expect(newFolderPath('projects/p', '.x')).toHaveProperty('error');
    expect(newFolderPath('projects/p', 'a/b')).toHaveProperty('error');
    expect(newFolderPath('projects/p', 'eda', ['eda'])).toHaveProperty('error');
  });
});

describe('moveTarget', () => {
  it('keeps the name and changes the folder', () => {
    expect(moveTarget('projects/p/a.ipynb', 'projects/p/models', [])).toEqual({ path: 'projects/p/models/a.ipynb' });
    expect(moveTarget('projects/p/models/old', 'projects/p', [])).toEqual({ path: 'projects/p/old' });
  });
  it('is nothing to do in the same folder', () => {
    expect(moveTarget('projects/p/a.ipynb', 'projects/p', ['a.ipynb'])).toBeNull();
  });
  it('refuses a folder into itself or below itself, and a taken name', () => {
    expect(moveTarget('projects/p/models', 'projects/p/models', [])).toHaveProperty('error');
    expect(moveTarget('projects/p/models', 'projects/p/models/old', [])).toHaveProperty('error');
    expect(moveTarget('projects/p/a.ipynb', 'projects/p/models', ['a.ipynb'])).toHaveProperty('error');
  });
});

describe('rebasePath', () => {
  it('follows a notebook when it or a folder above it moves', () => {
    expect(rebasePath('projects/p/a.ipynb', 'projects/p/a.ipynb', 'projects/p/m/a.ipynb')).toBe('projects/p/m/a.ipynb');
    expect(rebasePath('projects/p/models/c.ipynb', 'projects/p/models', 'projects/p/ml')).toBe('projects/p/ml/c.ipynb');
    expect(rebasePath('projects/p/modelsX/c.ipynb', 'projects/p/models', 'projects/p/ml')).toBe('projects/p/modelsX/c.ipynb');
  });
});

describe('ancestorFolders', () => {
  it('gives the folders between the root and a notebook', () => {
    expect(ancestorFolders('projects/p', 'projects/p/a/b/c.ipynb')).toEqual(['projects/p/a', 'projects/p/a/b']);
    expect(ancestorFolders('projects/p', 'projects/p/c.ipynb')).toEqual([]);
    expect(ancestorFolders('projects/p', 'elsewhere/c.ipynb')).toEqual([]);
  });
});

describe('isTaken', () => {
  it('ignores case, as Windows and macOS disks do', () => {
    expect(isTaken('test.ipynb', ['Test.ipynb'])).toBe(true);
    expect(isTaken('Models', ['models'])).toBe(true);
    expect(isTaken('other.ipynb', ['Test.ipynb'])).toBe(false);
  });
  it('makes new names and moves refuse a name that differs only in case', () => {
    expect(newFolderPath('projects/p', 'EDA', ['eda'])).toHaveProperty('error');
    expect(moveTarget('projects/p/A.ipynb', 'projects/p/m', ['a.ipynb'])).toHaveProperty('error');
  });
});

describe('notebookToReopen', () => {
  const tree = buildTree('projects/p', listings);
  it('reopens the last notebook when none is asked for and it still exists', () => {
    expect(notebookToReopen(undefined, 'projects/p/models/churn.ipynb', tree)).toBe('projects/p/models/churn.ipynb');
  });
  it('does nothing when one is asked for, none was open, or it is gone', () => {
    expect(notebookToReopen('projects/p/Alpha.ipynb', 'projects/p/zeta.ipynb', tree)).toBeUndefined();
    expect(notebookToReopen(undefined, null, tree)).toBeUndefined();
    expect(notebookToReopen(undefined, 'projects/p/deleted.ipynb', tree)).toBeUndefined();
  });
});
