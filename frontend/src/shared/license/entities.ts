/** The install's license as the server applies it now. */
export interface LicenseState {
  status: 'community' | 'active' | 'grace' | 'expired';
  customer?: string;
  plan: string;
  features: string[];
  seatsUsed: number;
  /** 0: unlimited. */
  seatLimit: number;
  expiresAt?: string;
  /** Until the end (active) or until grace runs out (grace). */
  daysLeft?: number;
  note?: string;
}
