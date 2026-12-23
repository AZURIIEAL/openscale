import type { ReactNode } from 'react';

type BadgeTone = 'neutral' | 'success' | 'danger' | 'warning' | 'info' | 'live' | 'brand';

interface BadgeProps {
  children: ReactNode;
  tone?: BadgeTone;
  dot?: boolean;
  /** Let a long label wrap; one-word tags stay on one line. */
  wrap?: boolean;
}

const TONES: Record<BadgeTone, { background: string; color: string }> = {
  neutral: { background: 'var(--surface-hover)', color: 'var(--text-body)' },
  success: { background: 'var(--success-tint)', color: 'var(--success)' },
  danger: { background: 'var(--danger-tint)', color: 'var(--danger)' },
  warning: { background: 'var(--warning-tint)', color: 'var(--warning)' },
  info: { background: 'var(--info-tint)', color: 'var(--info)' },
  live: { background: 'var(--live-tint)', color: 'var(--live)' },
  brand: { background: 'var(--brand-tint)', color: 'var(--brand)' },
};

/** A tinted tag for a property of something ("Demo", "3 warnings"). For the
 * outcome of a run, use StatusPill. */
export function Badge({ children, tone = 'neutral', dot = false, wrap = false }: BadgeProps) {
  return (
    <span className="os-badge" style={{ ...TONES[tone], whiteSpace: wrap ? 'normal' : undefined }}>
      {dot && <span aria-hidden="true" style={{ width: 7, height: 7, borderRadius: '50%', background: 'currentColor' }} />}
      {children}
    </span>
  );
}
