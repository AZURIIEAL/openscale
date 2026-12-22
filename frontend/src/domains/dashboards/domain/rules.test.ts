import { describe, expect, it } from 'vitest';
import { axisFor, chartPoints, formatCount, shownLabels } from './rules';

describe('formatCount', () => {
  it('scales to K and M', () => {
    expect(formatCount(999)).toBe((999).toLocaleString());
    expect(formatCount(1_990)).toBe((1_990).toLocaleString());
    expect(formatCount(12_900)).toBe('12.9K');
    expect(formatCount(40_000)).toBe('40K');
    expect(formatCount(-2_400_000_000)).toBe('-2.4B');
    expect(formatCount(3_400_000)).toBe('3.4M');
    expect(formatCount(undefined)).toBe('—');
  });
});

describe('chartPoints', () => {
  const result = { columns: ['day', 'n'], rows: [['a', 1], ['b', '2.5'], ['c', null], ['d', 'x']] };
  it('maps x and y, dropping non-numeric values', () => {
    expect(chartPoints(result, { x: 'day', y: 'n' })).toEqual([
      { label: 'a', value: 1 },
      { label: 'b', value: 2.5 },
    ]);
  });
  it('names a missing column', () => {
    expect(() => chartPoints(result, { x: 'hour', y: 'n' })).toThrow('"hour"');
    expect(() => chartPoints(result, { y: 'total' })).toThrow('"total"');
  });
});

describe('axisFor', () => {
  it('measures bars from zero, on both sides of it', () => {
    expect(axisFor([3, 95], true)).toEqual({ min: 0, max: 100, ticks: [0, 25, 50, 75, 100] });
    const both = axisFor([-30, 70], true);
    expect(both.min).toBeLessThanOrEqual(-30);
    expect(both.ticks).toContain(0);
  });
  it('fits a line to its values, small ones included', () => {
    const small = axisFor([0.11, 0.42], false);
    expect(small.min).toBe(0.1);
    expect(small.max).toBeGreaterThanOrEqual(0.42);
    expect(small.max).toBeLessThan(0.6);
  });
  it('copes with flat, zero and missing data', () => {
    for (const v of [[5, 5], [0], []]) {
      for (const zero of [true, false]) {
        const a = axisFor(v, zero);
        expect(a.max).toBeGreaterThan(a.min);
        expect(a.ticks.length).toBeLessThan(12);
      }
    }
  });
});

describe('shownLabels', () => {
  const years = Array.from({ length: 40 }, (_, i) => String(1990 + i));
  it('shows them all when they fit, else every nth', () => {
    expect(shownLabels(['a', 'b'], 300).size).toBe(2);
    const some = shownLabels(years, 300);
    expect(some.has(0)).toBe(true);
    expect(some.size).toBeLessThan(9);
    expect(some.size).toBeGreaterThan(3);
  });
});
