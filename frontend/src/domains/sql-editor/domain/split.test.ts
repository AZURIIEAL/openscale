import { describe, expect, it } from 'vitest';
import { clampSplit, SPLIT_DEFAULT, splitForKey } from './split';

describe('SQL Editor split', () => {
  it('keeps both sides visible', () => {
    expect(clampSplit(3)).toBe(20);
    expect(clampSplit(97)).toBe(80);
    expect(clampSplit(51.6)).toBe(52);
    expect(clampSplit(NaN)).toBe(SPLIT_DEFAULT);
  });
  it('moves with the keyboard', () => {
    expect(splitForKey('ArrowDown', 45)).toBe(50);
    expect(splitForKey('ArrowUp', 22)).toBe(20);
    expect(splitForKey('End', 45)).toBe(80);
    expect(splitForKey('a', 45)).toBeNull();
  });
});
