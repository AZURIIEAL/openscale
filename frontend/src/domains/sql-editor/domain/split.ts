/** How the SQL Editor's height is shared between the query and the results. */
export const SPLIT_DEFAULT = 45;
const MIN = 20;
const MAX = 80;

/** The query's share in percent, kept so neither side disappears. */
export function clampSplit(percent: number): number {
  return Number.isFinite(percent) ? Math.min(MAX, Math.max(MIN, Math.round(percent))) : SPLIT_DEFAULT;
}

/** The share after an arrow key on the divider, or null for other keys. */
export function splitForKey(key: string, percent: number): number | null {
  switch (key) {
    case 'ArrowUp':
      return clampSplit(percent - 5);
    case 'ArrowDown':
      return clampSplit(percent + 5);
    case 'Home':
      return MIN;
    case 'End':
      return MAX;
    default:
      return null;
  }
}
