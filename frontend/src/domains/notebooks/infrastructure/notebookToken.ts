import { apiPost } from '@/shared/api/httpClient';

/**
 * The token the editor hands each kernel, so openscale.dataset() and
 * openscale.sql() read as the person using the notebook (POST
 * /api/auth/notebook-token, 12 hours). Minting one revokes the last, so a
 * page keeps one and shares it between its notebooks; `fresh` (a kernel
 * restart) mints a new one.
 */
let cached: { token: string; expiresAt: number } | null = null;
let pending: Promise<string> | null = null;

const HOUR = 3_600_000;

export function notebookToken(fresh = false): Promise<string> {
  if (!fresh && cached && cached.expiresAt - Date.now() > HOUR) return Promise.resolve(cached.token);
  if (pending) return pending;
  pending = apiPost<{ token: string; expiresAt: string }>('/api/auth/notebook-token')
    .then((r) => {
      cached = { token: r.token, expiresAt: Date.parse(r.expiresAt) };
      return r.token;
    })
    .finally(() => {
      pending = null;
    });
  return pending;
}
