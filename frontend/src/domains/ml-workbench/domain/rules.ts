import type { MlRun } from './entities';

/** Not finished yet, by MLflow's own status. */
export const inProgress = (run: MlRun) => run.status === 'RUNNING' || run.status === 'SCHEDULED';

/** Metrics people look for first, in that order; the rest follow by name. */
const FAMILIAR = ['r2', 'accuracy', 'f1_macro', 'rmse', 'mae'];

const LABELS: Record<string, string> = {
  r2: 'R²',
  accuracy: 'Accuracy',
  f1_macro: 'F1 (macro)',
  rmse: 'RMSE',
  mae: 'MAE',
};

/** Every metric any run logged, familiar ones first. */
export function metricKeys(runs: MlRun[]): string[] {
  const keys = new Set(runs.flatMap((r) => Object.keys(r.metrics)));
  const rank = (k: string) => {
    const i = FAMILIAR.indexOf(k);
    return i === -1 ? FAMILIAR.length : i;
  };
  return [...keys].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

/** Errors and losses go down; scores go up. */
export function higherIsBetter(key: string): boolean {
  return !/(^|_)(mae|mse|rmse|loss|error)$/.test(key);
}

/** The finished run with the best value of `key`, if any has it. */
export function bestRun(runs: MlRun[], key: string): MlRun | undefined {
  const up = higherIsBetter(key);
  let best: MlRun | undefined;
  for (const r of runs) {
    const v = r.metrics[key];
    if (r.status !== 'FINISHED' || v === undefined || Number.isNaN(v)) continue;
    if (!best || (up ? v > best.metrics[key] : v < best.metrics[key])) best = r;
  }
  return best;
}

/** The metric the screen ranks by until someone picks another: the one most
 * runs have, so classifiers aren't ranked by the one regression's R². */
export function defaultMetric(runs: MlRun[]): string | undefined {
  const count = (k: string) => runs.filter((r) => r.metrics[k] !== undefined).length;
  return metricKeys(runs).sort((a, b) => count(b) - count(a))[0];
}

/** "species from penguins" for train runs; the run's own name otherwise. */
export function runTitle(run: MlRun): string {
  const { target, dataset } = run.params;
  return target && dataset ? `${target} from ${dataset}` : run.name;
}

export function featureList(run: MlRun): string[] {
  return (run.params.features ?? '')
    .split(',')
    .map((f) => f.trim())
    .filter(Boolean);
}

export function formatMetric(value: number): string {
  return value.toLocaleString('en-US', { maximumSignificantDigits: 4 });
}

export function metricLabel(key: string): string {
  return LABELS[key] ?? key;
}

/** How long a finished run took: "10s", "2m 5s"; empty while running. */
export function runDuration(run: MlRun): string {
  if (!run.startedAt || !run.endedAt) return '';
  const seconds = Math.round((Date.parse(run.endedAt) - Date.parse(run.startedAt)) / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? `${minutes}m ${seconds % 60}s` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}
