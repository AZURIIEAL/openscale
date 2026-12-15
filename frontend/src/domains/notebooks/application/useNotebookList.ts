import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { notebookEntries, projectNotebookDir } from '../domain/rules';
import { contents, ensureDir } from '../infrastructure/jupyterApi';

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

/** The project's notebooks (its own folder, made on first visit) and the
 * shipped examples at the server's root. */
export function useNotebookList(projectSlug: string) {
  const dir = projectNotebookDir(projectSlug);
  return useQuery({
    queryKey: notebookListKey(projectSlug),
    queryFn: async () => {
      await ensureDir(dir);
      const [own, root] = await Promise.all([contents.list(dir), contents.list('')]);
      return { dir, own: notebookEntries(own), examples: notebookEntries(root) };
    },
    retry: 1,
  });
}

export function useNotebookFiles(projectSlug: string) {
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: notebookListKey(projectSlug) });
  return {
    create: useMutation({ mutationFn: (path: string) => contents.write(path, EMPTY_NOTEBOOK), onSettled: refresh }),
    rename: useMutation({ mutationFn: ({ from, to }: { from: string; to: string }) => contents.rename(from, to), onSettled: refresh }),
    remove: useMutation({ mutationFn: (path: string) => contents.remove(path), onSettled: refresh }),
  };
}
