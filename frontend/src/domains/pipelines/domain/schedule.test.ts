import { describe, expect, it } from 'vitest';
import { SCHEDULE_PRESETS, nextRunLabel, presetFor } from './schedule';

describe('schedule presets', () => {
  it('starts with "not scheduled"', () => {
    expect(SCHEDULE_PRESETS[0]).toEqual({ label: 'Not scheduled (run by hand)', expr: '' });
  });

  it('finds the preset for a saved expression, else custom', () => {
    expect(presetFor('')).toBe('');
    expect(presetFor('0 2 * * *')).toBe('0 2 * * *');
    expect(presetFor(' @hourly ')).toBe('@hourly');
    expect(presetFor('15 4 * * 3')).toBe('custom');
  });
});

describe('nextRunLabel', () => {
  const now = new Date('2026-12-15T10:00:00Z');
  it('says how long until the next run', () => {
    expect(nextRunLabel('2026-12-15T10:00:30Z', now)).toBe('next run in under a minute');
    expect(nextRunLabel('2026-12-15T10:45:00Z', now)).toBe('next run in 45 min');
    expect(nextRunLabel('2026-12-15T13:10:00Z', now)).toBe('next run in 3 h');
    expect(nextRunLabel('2026-12-18T10:00:00Z', now)).toBe('next run in 3 days');
  });
  it('says when a run is due now', () => {
    expect(nextRunLabel('2026-12-15T09:59:00Z', now)).toBe('starting now');
  });
  it('is empty without a next run', () => {
    expect(nextRunLabel(undefined, now)).toBe('');
  });
});
