import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { projectNotebookDir } from '../domain/rules';
import { buildTree } from '../domain/tree';
import { contents, ensureDir, listFolders } from '../infrastructure/jupyterApi';

const EMPTY_NOTEBOOK = {
  cells: [
    {
      cell_type: 'code',
      id: 'first',
      source: ["# This project's datasets. Load one with openscale.dataset(\"name\"), or pick it under Datasets.\n", 'openscale.datasets()'],
      metadata: {},
      outputs: [],
      execution_count: null,
    },
  ],
  metadata: { kernelspec: { name: 'python3', display_name: 'Python 3', language: 'python' }, language_info: { name: 'python' } },
  nbformat: 4,
  nbformat_minor: 5,
};

export const notebookListKey = (projectSlug: string) => ['notebooks', projectSlug] as const;

/** The project's notebooks and folders, under its own folder on the
 * notebook server (made on first visit). */
export function useNotebookList(projectSlug: string) {
  const dir = projectNotebookDir(projectSlug);
  return useQuery({
    queryKey: notebookListKey(projectSlug),
    queryFn: async () => {
      await ensureDir(dir);
      return { dir, tree: buildTree(dir, await listFolders(dir)) };
    },
    retry: 1,
  });
}

export function useNotebookFiles(projectSlug: string) {
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: notebookListKey(projectSlug) });
  return {
    /** Creates a notebook; never writes over one that's there (a PUT would). */
    create: useMutation({
      mutationFn: async (path: string) => {
        if (await contents.exists(path)) throw new Error(`There’s already a notebook called ${path.split('/').pop()!.replace(/\.ipynb$/, '')}.`);
        return contents.write(path, EMPTY_NOTEBOOK);
      },
      onSettled: refresh,
    }),
    mkdir: useMutation({ mutationFn: (path: string) => contents.mkdir(path), onSettled: refresh }),
    /** Rename or move a notebook or folder. */
    rename: useMutation({ mutationFn: ({ from, to }: { from: string; to: string }) => contents.rename(from, to), onSettled: refresh }),
    /** Deletes the paths in order (a folder's contents before the folder). */
    remove: useMutation({
      mutationFn: async (paths: string[]) => {
        for (const p of paths) await contents.remove(p);
      },
      onSettled: refresh,
    }),
  };
}
