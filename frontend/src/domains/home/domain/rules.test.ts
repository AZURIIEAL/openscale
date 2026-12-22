import { describe, expect, it } from 'vitest';
import { toActivityTrend, toHomeStats } from './rules';
import type { ProjectHomeStats } from './entities';

function stats(overrides: Partial<ProjectHomeStats> = {}): ProjectHomeStats {
  return {
    datasets: 3,
    totalRows: 1_250_000,
    storageBytes: 5 * 1024 * 1024,
    pipelines: 2,
    savedQueries: 4,
    runsByDay: [],
    lastRunAt: null,
    ...overrides,
  };
}

describe('toHomeStats', () => {
  it('turns the project stats into the figures strip', () => {
    expect(toHomeStats(stats())).toEqual([
      { id: 'datasets', label: 'datasets', value: '3' },
      { id: 'rows', label: 'rows', value: '1.3M' },
      { id: 'storage', label: 'stored', value: '5.00 MB' },
      { id: 'pipelines', label: 'pipelines', value: '2' },
      { id: 'queries', label: 'saved queries', value: '4' },
    ]);
  });

  it('shows zeros, not dashes, for an empty project', () => {
    const cards = toHomeStats(stats({ datasets: 0, totalRows: 0, storageBytes: 0, pipelines: 0, savedQueries: 0 }));
    expect(cards.map((c) => c.value)).toEqual(['0', '0', '0 B', '0', '0']);
  });
});

describe('toActivityTrend', () => {
  const day = (date: string, runs: number, failed = 0) => ({ date, runs, failed });

  it('keeps the days in order with runs and failures side by side', () => {
    const trend = toActivityTrend([day('2026-12-01', 2, 1), day('2026-12-02', 0), day('2026-12-03', 5)]);
    expect(trend.values).toEqual([2, 0, 5]);
    expect(trend.failed).toEqual([1, 0, 0]);
    expect(trend.labels).toEqual(['2026-12-01', '2026-12-02', '2026-12-03']);
    expect(trend.totalLabel).toBe('7 runs');
  });

  it('compares the later half of the window with the earlier half', () => {
    const up = toActivityTrend([day('a', 2), day('b', 2), day('c', 3), day('d', 3)]);
    expect(up.changeLabel).toBe('▲ 50.0%');
    const down = toActivityTrend([day('a', 4), day('b', 4), day('c', 1), day('d', 1)]);
    expect(down.changeLabel).toBe('▼ 75.0%');
  });

  it('has no percentage to show when the earlier half was idle', () => {
    expect(toActivityTrend([day('a', 0), day('b', 3)]).changeLabel).toBe('');
    expect(toActivityTrend([]).totalLabel).toBe('0 runs');
  });

  it('says "1 run", not "1 runs"', () => {
    expect(toActivityTrend([day('a', 1)]).totalLabel).toBe('1 run');
  });
});
