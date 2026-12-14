/**
 * Thin fetch wrapper every HTTP gateway adapter builds on. Centralizes the
 * control-plane base URL and JSON error handling so individual gateways
 * (HttpSystemHealthGateway, and future ones) stay one-liners.
 */
// Empty by default: requests go to the page's own origin, and the Vite dev
// server forwards /api to the control-plane (vite.config.ts). That keeps the
// app working from any address it's opened at -- localhost or another
// machine on the LAN -- without CORS. Set it only to call a control-plane
// on a different origin directly.
export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? '';

/** An error response; status lets callers tell 401/403/404 apart. */
export class ApiError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

let unauthorizedHandler: (() => void) | null = null;

/** Called whenever a request outside /api/auth/ answers 401: the session
 * ended (signed out elsewhere, expired, password reset). The auth gate
 * registers itself here and shows the sign-in screen. */
export function onUnauthorized(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

async function request(method: string, path: string, body?: unknown): Promise<Response> {
  const res = await fetch(`${API_BASE_URL}${path}`, {
    method,
    credentials: 'same-origin',
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) {
    if (res.status === 401 && !path.startsWith('/api/auth/')) unauthorizedHandler?.();
    throw new ApiError(`${method} ${path} failed: ${res.status} ${await readErrorBody(res)}`, res.status);
  }
  return res;
}

/** For endpoints that answer 204 No Content. */
export async function apiSend(method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<void> {
  await request(method, path, body);
}

export async function apiGet<T>(path: string): Promise<T> {
  return (await request('GET', path)).json() as Promise<T>;
}

export async function apiPost<T>(path: string, body?: unknown): Promise<T> {
  return (await request('POST', path, body)).json() as Promise<T>;
}

export async function apiPut<T>(path: string, body: unknown): Promise<T> {
  return (await request('PUT', path, body)).json() as Promise<T>;
}

export async function apiPatch<T>(path: string, body: unknown): Promise<T> {
  return (await request('PATCH', path, body)).json() as Promise<T>;
}

export async function apiDelete(path: string): Promise<void> {
  await request('DELETE', path);
}

/** Builds a ws://.../wss://... URL from the same base the HTTP helpers use. */
export function wsUrl(path: string): string {
  const base = API_BASE_URL || window.location.origin;
  return `${base.replace(/^http/, 'ws')}${path}`;
}

/** The control-plane writes validation errors as a plain-text body (via
 * http.Error), so surface that instead of a bare status text. */
async function readErrorBody(res: Response): Promise<string> {
  try {
    const text = (await res.text()).trim();
    return text || res.statusText;
  } catch {
    return res.statusText;
  }
}
