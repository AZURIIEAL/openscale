export const inputClass = 'os-well rounded-lg px-3 py-2 text-[13px] w-full';
export const inputStyle = { background: 'transparent', border: 'none', color: 'var(--text-body)', outline: 'none' } as const;

export function formatDate(iso?: string): string {
  return iso ? new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '—';
}
