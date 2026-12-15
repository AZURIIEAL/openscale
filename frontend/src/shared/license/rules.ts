import type { LicenseState } from './entities';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** "4 of 10 paid seats used"; paid seats are editors and up. */
export function seatSummary(s: LicenseState): string {
  return s.seatLimit === 0 ? `${s.seatsUsed} paid seats, unlimited` : `${s.seatsUsed} of ${s.seatLimit} paid seats used`;
}

/** Whether one more editor (or above) would be refused. */
export function seatsFull(s: LicenseState): boolean {
  return s.seatLimit !== 0 && s.seatsUsed >= s.seatLimit;
}

/** What to tell people about the license, "" when nothing needs saying. */
export function licenseNotice(s: LicenseState): string {
  switch (s.status) {
    case 'community':
      return `This install runs the free tier: up to ${s.seatLimit} people with a paid role (editor and up). Viewers are always free.`;
    case 'grace':
      return `The license ended. It still counts for ${plural(s.daysLeft ?? 0, 'day')}; renew it to avoid falling back to the free tier.`;
    case 'expired':
      return `The license expired. Everyone keeps working, but new paid roles are limited to the free tier’s ${s.seatLimit} paid seats until it is renewed.`;
    default:
      return s.daysLeft !== undefined && s.daysLeft <= 30 ? `The license ends in ${plural(s.daysLeft, 'day')}.` : '';
  }
}
