import { afterEach, describe, expect, it, vi } from 'vitest';
import { contents } from './jupyterApi';

const answer = (status: number, body: unknown = {}) => {
  const fetch = vi.fn((_url: string, _init?: RequestInit) => Promise.resolve(new Response(status === 204 ? null : JSON.stringify(body), { status })));
  vi.stubGlobal('fetch', fetch);
  return fetch;
};
afterEach(() => vi.unstubAllGlobals());

describe('contents', () => {
  it('never takes a listing or a notebook from the browser cache', async () => {
    const fetch = answer(200, { content: [] });
    await contents.list('projects/sales');
    await contents.read('projects/sales/a.ipynb');
    expect(fetch.mock.calls.map(([, init]) => init?.cache)).toEqual(['no-store', 'no-store']);
  });
  it('counts a file that is already gone as deleted', async () => {
    answer(404, { message: 'File or directory does not exist' });
    await expect(contents.remove('projects/sales/a.ipynb')).resolves.toBeUndefined();
  });
  it('still says why another delete failed', async () => {
    answer(400, { message: 'Directory not empty' });
    await expect(contents.remove('projects/sales/old')).rejects.toThrow('Directory not empty');
  });
});
