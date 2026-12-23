/** How a chart writes a value. `step` is the smallest difference that has to
 * show: values that far apart must not read the same. */
export type ValueFormat = (value: number, step?: number) => string;

/** 12.0 -> "12", 12.94 -> "12.9". */
const short = (n: number, decimals: number) => String(Number(n.toFixed(decimals)));

/** Decimals needed to write n exactly, give or take rounding noise. */
function decimalsOf(n: number): number {
  for (let d = 0; d < 20; d++) {
    const scaled = n * 10 ** d;
    if (Math.abs(scaled - Math.round(scaled)) < 1e-6 * Math.abs(scaled)) return d;
  }
  return 20;
}

/** Whole numbers in full below 10,000, then 12.9K, 3.4M, 1.2B. A small number
 * keeps its first digits rather than reading as 0. */
export function formatCount(value: number | undefined, step?: number): string {
  if (value === undefined) return '—';
  const size = Math.abs(value);
  const [unit, suffix] = size >= 1e9 ? [1e9, 'B'] : size >= 1e6 ? [1e6, 'M'] : size >= 1e4 ? [1e3, 'K'] : [1, ''];
  if (unit > 1) {
    const decimals = step ? decimalsOf(step / unit) : 1;
    // Past three decimals the whole number is easier to read.
    return decimals > 3 ? value.toLocaleString(undefined, { maximumFractionDigits: decimalsOf(step!) }) : short(value / unit, decimals) + suffix;
  }
  if (value === 0) return '0';
  if (size < 1e-4) return Number(value.toPrecision(3)).toExponential();
  if (step) return value.toLocaleString(undefined, { maximumFractionDigits: decimalsOf(step) });
  return value.toLocaleString(undefined, size < 1 ? { maximumSignificantDigits: 3 } : undefined);
}

export interface Axis {
  min: number;
  max: number;
  /** Round values from min to max, both included. */
  ticks: number[];
}

/** An axis with round ends and a few round steps. Bars need `fromZero`: a
 * bar's length only means something measured from nothing. */
export function axisFor(values: number[], fromZero: boolean, steps = 4): Axis {
  let lo = Math.min(...values, ...(fromZero ? [0] : []));
  let hi = Math.max(...values, ...(fromZero ? [0] : []));
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) [lo, hi] = [0, 1];
  if (lo === hi) {
    // One flat value: give it room, on the side away from zero if bars.
    if (lo === 0) hi = 1;
    else if (!fromZero) [lo, hi] = [lo - Math.abs(lo) * 0.1, hi + Math.abs(hi) * 0.1];
  }
  const rough = (hi - lo) / steps;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = ([1, 2, 2.5, 5, 10].find((m) => m * power >= rough) ?? 10) * power;
  const first = Math.floor(lo / step + 1e-9);
  const last = Math.ceil(hi / step - 1e-9);
  // Multiplying whole steps, then trimming, avoids 0.30000000000000004.
  const ticks = Array.from({ length: last - first + 1 }, (_, i) => Number(((first + i) * step).toPrecision(12)));
  return { min: ticks[0], max: ticks[ticks.length - 1], ticks };
}

/** Which labels fit along an axis: evenly spaced, starting with the first. */
export function shownLabels(labels: string[], width: number): Set<number> {
  const longest = Math.min(16, Math.max(1, ...labels.map((l) => l.length)));
  const fit = Math.max(1, Math.floor(width / (longest * 7 + 14)));
  const stride = Math.max(1, Math.ceil(labels.length / fit));
  return new Set(labels.map((_, i) => i).filter((i) => i % stride === 0));
}

/** What a chart leaves out of its query's result, if anything. `drawn` is how
 * many rows became points. */
export function chartNotes(result: { rows: unknown[][]; truncated: boolean }, y: string, drawn: number): string[] {
  const rows = result.rows.length;
  const dropped = rows - drawn;
  const notes: string[] = [];
  if (result.truncated) notes.push(`Drawn from the first ${rows.toLocaleString()} rows only: the query returns more. Group or limit it to show everything.`);
  if (dropped > 0) notes.push(`${dropped.toLocaleString()} ${dropped === 1 ? 'row has' : 'rows have'} no number in ${y} and ${dropped === 1 ? 'is' : 'are'} left out.`);
  return notes;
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
