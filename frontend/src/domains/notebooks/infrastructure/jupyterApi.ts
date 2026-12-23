import type { ContentsItem } from '../domain/rules';

/**
 * Jupyter's REST API, on the page's own origin. The dev proxy and the
 * deploy gateway add Jupyter's token (and the gateway lets only instance
 * admins through), so nothing secret is in the browser.
 */
export const JUPYTER_API = `${import.meta.env.VITE_JUPYTER_BASE_URL ?? '/jupyter'}/api`;

const encodePath = (path: string) => path.split('/').map(encodeURIComponent).join('/');

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${JUPYTER_API}/${path}`, {
    method,
    credentials: 'same-origin',
    // Jupyter sends Last-Modified and no Cache-Control, so a browser may reuse
    // an answer for days: deleted files stay listed, and an old copy of a
    // notebook could open and be saved over the new one.
    cache: 'no-store',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    let message = `${res.status} ${res.statusText}`;
    try {
      message = ((await res.json()) as { message?: string }).message || message;
    } catch {
      /* not JSON */
    }
    throw new JupyterError(res.status, message);
  }
  return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
}

export class JupyterError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export const contents = {
  list: async (dir: string) => (await call<{ content: ContentsItem[] }>('GET', `contents/${encodePath(dir)}?content=1`)).content,
  read: async (path: string) => (await call<{ content: unknown }>('GET', `contents/${encodePath(path)}?type=notebook&content=1`)).content,
  /** Whether something is at `path`, in any case (on Windows and macOS disks
   * "test.ipynb" and "Test.ipynb" are one file). Looks in the folder's listing,
   * so a free name isn't a 404 in the console. */
  exists: async (path: string) => {
    const slash = path.lastIndexOf('/');
    const name = path.slice(slash + 1).toLowerCase();
    const items = await contents.list(slash < 0 ? '' : path.slice(0, slash));
    return items.some((i) => i.name.toLowerCase() === name);
  },
  write: (path: string, notebook: unknown) => call<ContentsItem>('PUT', `contents/${encodePath(path)}`, { type: 'notebook', format: 'json', content: notebook }),
  mkdir: (path: string) => call<ContentsItem>('PUT', `contents/${encodePath(path)}`, { type: 'directory' }),
  rename: (from: string, to: string) => call<ContentsItem>('PATCH', `contents/${encodePath(from)}`, { path: to }),
  /** Already gone (deleted in JupyterLab, or another tab) is deleted too. */
  remove: (path: string) =>
    call<void>('DELETE', `contents/${encodePath(path)}`).catch((e: unknown) => {
      if (!(e instanceof JupyterError && e.status === 404)) throw e;
    }),
};

/** Makes sure every folder on `dir` exists (looking in each parent's
 * listing, so a missing folder isn't a 404 in the console). */
export async function ensureDir(dir: string): Promise<void> {
  let parent = '';
  for (const part of dir.split('/')) {
    const path = parent ? `${parent}/${part}` : part;
    const siblings = await contents.list(parent);
    if (!siblings.some((i) => i.name === part && i.type === 'directory')) await contents.mkdir(path);
    parent = path;
  }
}

/** Every folder's listing under `root` (keyed by folder path), walking
 * each level's subfolders in parallel. Hidden folders are skipped. */
export async function listFolders(root: string): Promise<Record<string, ContentsItem[]>> {
  const out: Record<string, ContentsItem[]> = {};
  const walk = async (dir: string): Promise<void> => {
    const items = await contents.list(dir);
    out[dir] = items;
    await Promise.all(items.filter((i) => i.type === 'directory' && !i.name.startsWith('.')).map((i) => walk(i.path)));
  };
  await walk(root);
  return out;
}

export interface Session {
  id: string;
  kernel: { id: string; execution_state?: string };
}

/** The notebook's kernel session: Jupyter returns the existing one for a
 * path, so reopening a notebook finds its kernel (and variables) again. */
export const sessions = {
  open: (path: string) =>
    call<Session>('POST', 'sessions', { path, name: path.split('/').pop(), type: 'notebook', kernel: { name: 'python3' } }),
  interrupt: (kernelId: string) => call<void>('POST', `kernels/${kernelId}/interrupt`),
  restart: (kernelId: string) => call<unknown>('POST', `kernels/${kernelId}/restart`),
};

export function kernelSocketUrl(kernelId: string, clientSession: string): string {
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
  return `${scheme}://${location.host}${JUPYTER_API}/kernels/${kernelId}/channels?session_id=${clientSession}`;
}
