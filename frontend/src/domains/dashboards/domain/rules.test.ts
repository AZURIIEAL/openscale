import { describe, expect, it } from 'vitest';
import { chartPoints, formatCount } from './rules';

describe('formatCount', () => {
  it('scales to K and M', () => {
    expect(formatCount(999)).toBe((999).toLocaleString());
    expect(formatCount(1_000)).toBe('1.0K');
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
