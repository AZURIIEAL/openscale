import { describe, expect, it } from 'vitest';
import type { MlRun } from './entities';
import { bestRun, defaultMetric, featureList, formatMetric, higherIsBetter, inProgress, metricKeys, metricLabel, runDuration, runTitle } from './rules';

const run = (id: string, metrics: Record<string, number>, params: Record<string, string> = {}, extra: Partial<MlRun> = {}): MlRun => ({
  id,
  name: `run-${id}`,
  status: 'FINISHED',
  metrics,
  params,
  ...extra,
});

describe('inProgress', () => {
  it('is a run MLflow still has open', () => {
    expect(['RUNNING', 'SCHEDULED', 'FINISHED', 'FAILED'].map((status) => inProgress(run('a', {}, {}, { status })))).toEqual([true, true, false, false]);
  });
});

describe('metricKeys', () => {
  it('lists every metric any run has, the familiar ones first', () => {
    const runs = [run('a', { mae: 1, r2: 0.5 }), run('b', { zeta: 2, accuracy: 0.9 })];
    expect(metricKeys(runs)).toEqual(['r2', 'accuracy', 'mae', 'zeta']);
  });
  it('is empty without runs', () => {
    expect(metricKeys([])).toEqual([]);
  });
});

describe('higherIsBetter', () => {
  it('knows error-like metrics go down', () => {
    expect(higherIsBetter('r2')).toBe(true);
    expect(higherIsBetter('accuracy')).toBe(true);
    expect(higherIsBetter('rmse')).toBe(false);
    expect(higherIsBetter('mae')).toBe(false);
    expect(higherIsBetter('val_loss')).toBe(false);
    expect(higherIsBetter('log_loss')).toBe(false);
  });
});

describe('bestRun', () => {
  const runs = [run('a', { r2: 0.5, rmse: 3 }), run('b', { r2: 0.8, rmse: 4 }), run('c', {})];
  it('picks the highest score', () => {
    expect(bestRun(runs, 'r2')?.id).toBe('b');
  });
  it('picks the lowest error', () => {
    expect(bestRun(runs, 'rmse')?.id).toBe('a');
  });
  it('ignores runs without the metric, and failed runs', () => {
    expect(bestRun([run('x', { r2: 0.99 }, {}, { status: 'FAILED' }), run('y', { r2: 0.1 })], 'r2')?.id).toBe('y');
    expect(bestRun(runs, 'nope')).toBeUndefined();
  });
});

describe('defaultMetric', () => {
  it('is the first familiar metric', () => {
    expect(defaultMetric([run('a', { mae: 1, r2: 0.5 })])).toBe('r2');
    expect(defaultMetric([run('a', { f1_macro: 1, accuracy: 0.5 })])).toBe('accuracy');
    expect(defaultMetric([])).toBeUndefined();
  });
  it('is one most runs have, not one regression among classifiers', () => {
    expect(defaultMetric([run('a', { accuracy: 0.9 }), run('b', { accuracy: 0.8 }), run('c', { r2: 0.5 })])).toBe('accuracy');
  });
});

describe('runTitle', () => {
  it('says what was predicted from what', () => {
    expect(runTitle(run('a', {}, { target: 'species', dataset: 'penguins' }))).toBe('species from penguins');
  });
  it('falls back to the run name', () => {
    expect(runTitle(run('a', {}))).toBe('run-a');
  });
});

describe('featureList', () => {
  it('splits the features param', () => {
    expect(featureList(run('a', {}, { features: 'a,b, c' }))).toEqual(['a', 'b', 'c']);
    expect(featureList(run('a', {}))).toEqual([]);
  });
});

describe('formatMetric', () => {
  it('keeps four significant digits', () => {
    expect(formatMetric(0.956521)).toBe('0.9565');
    expect(formatMetric(1234.5678)).toBe('1,235');
    expect(formatMetric(0)).toBe('0');
  });
});

describe('metricLabel', () => {
  it('names the familiar metrics', () => {
    expect(metricLabel('r2')).toBe('R²');
    expect(metricLabel('f1_macro')).toBe('F1 (macro)');
    expect(metricLabel('custom_thing')).toBe('custom_thing');
  });
});

describe('runDuration', () => {
  it('formats how long the run took', () => {
    expect(runDuration(run('a', {}, {}, { startedAt: '2026-01-01T00:00:00Z', endedAt: '2026-01-01T00:00:10.4Z' }))).toBe('10s');
    expect(runDuration(run('a', {}, {}, { startedAt: '2026-01-01T00:00:00Z', endedAt: '2026-01-01T00:02:05Z' }))).toBe('2m 5s');
    expect(runDuration(run('a', {}, {}, { startedAt: '2026-01-01T00:00:00Z' }))).toBe('');
  });
});
