import { describe, expect, it } from 'vitest';
import { licenseNotice, seatSummary, seatsFull } from './rules';
import type { LicenseState } from './entities';

const base: LicenseState = { status: 'active', plan: 'team', features: [], seatsUsed: 4, seatLimit: 10, daysLeft: 200 };

describe('seats', () => {
  it('summarises paid seats', () => {
    expect(seatSummary(base)).toBe('4 of 10 paid seats used');
    expect(seatSummary({ ...base, seatLimit: 0 })).toBe('4 paid seats, unlimited');
    expect(seatSummary({ ...base, seatsUsed: 1, seatLimit: 3 })).toBe('1 of 3 paid seats used');
  });
  it('knows when they are full', () => {
    expect(seatsFull(base)).toBe(false);
    expect(seatsFull({ ...base, seatsUsed: 10 })).toBe(true);
    expect(seatsFull({ ...base, seatsUsed: 99, seatLimit: 0 })).toBe(false);
  });
});

describe('licenseNotice', () => {
  it('stays quiet while a license has time left', () => {
    expect(licenseNotice(base)).toBe('');
  });
  it('warns a month ahead, in grace and after', () => {
    expect(licenseNotice({ ...base, daysLeft: 20 })).toMatch(/ends in 20 days/);
    expect(licenseNotice({ ...base, daysLeft: 1 })).toMatch(/ends in 1 day\b/);
    expect(licenseNotice({ ...base, status: 'grace', daysLeft: 5 })).toMatch(/ended.*5 days/);
    expect(licenseNotice({ ...base, status: 'expired', seatLimit: 3 })).toMatch(/expired.*3 paid seats/);
  });
  it('describes the free tier', () => {
    expect(licenseNotice({ ...base, status: 'community', plan: 'community', seatLimit: 3 })).toMatch(/free tier.*3/);
  });
});
