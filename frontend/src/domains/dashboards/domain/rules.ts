export function formatCount(value: number | undefined): string {
  if (value === undefined) return '—';
  if (Math.abs(value) >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (Math.abs(value) >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return value.toLocaleString();
}

/** A saved query's result as chart points: x labels the point, y must be a
 * number (rows where it isn't are dropped). Throws, naming the column, when
 * x or y isn't in the result, so the tile can say what to fix. */
export function chartPoints(
  result: { columns: string[]; rows: unknown[][] },
  chart: { x?: string; y: string },
): { label: string; value: number }[] {
  const yi = result.columns.indexOf(chart.y);
  const xi = chart.x ? result.columns.indexOf(chart.x) : -1;
  if (yi < 0) throw new Error(`column "${chart.y}" is not in the result`);
  if (chart.x && xi < 0) throw new Error(`column "${chart.x}" is not in the result`);
  return result.rows.flatMap((row) => {
    const value = typeof row[yi] === 'number' ? row[yi] : Number(row[yi]);
    if (row[yi] === null || row[yi] === '' || !Number.isFinite(value)) return [];
    return [{ label: xi >= 0 ? String(row[xi] ?? '') : '', value }];
  });
}
