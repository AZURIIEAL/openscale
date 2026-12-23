import { describe, expect, it } from 'vitest';
import { axisFor, chartNotes, chartPoints, formatCount, shownLabels } from './rules';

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
  it('never shows a small number as zero', () => {
    expect(formatCount(0.00042)).toBe((0.00042).toLocaleString(undefined, { maximumSignificantDigits: 3 }));
    expect(formatCount(0.00000012)).toBe('1.2e-7');
    expect(formatCount(0)).toBe('0');
  });
  it('tells every step of an axis apart, whatever its range', () => {
    const ranges = [[7.9e9, 8.043e9], [0.0002, 0.00048], [1_204_441_000, 1_204_441_190], [0, 3e-8], [-0.004, 0.003], [9_800, 10_400], [0, 12_500], [1.5e6, 2.4e6]];
    for (const r of ranges) {
      const { ticks } = axisFor(r, false);
      const shown = ticks.map((t) => formatCount(t, ticks[1] - ticks[0]));
      expect(new Set(shown).size, shown.join(' | ')).toBe(ticks.length);
    }
    expect(formatCount(7.95e9, 5e7)).toBe('7.95B');
    expect(formatCount(20_000, 10_000)).toBe('20K');
  });
});

describe('chartNotes', () => {
  const result = (n: number, truncated: boolean) => ({ columns: ['d', 'n'], rows: Array.from({ length: n }, () => ['a', 1]), truncated });
  it('says nothing when everything is drawn', () => {
    expect(chartNotes(result(3, false), 'n', 3)).toEqual([]);
  });
  it('says when the result was cut off or rows could not be drawn', () => {
    expect(chartNotes(result(500, true), 'n', 500)[0]).toContain('first 500 rows');
    expect(chartNotes(result(5, false), 'n', 3)[0]).toBe('2 rows have no number in n and are left out.');
    expect(chartNotes(result(5, false), 'n', 4)[0]).toBe('1 row has no number in n and is left out.');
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
