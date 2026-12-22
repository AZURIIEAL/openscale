import { ArrowUp, ArrowDown } from 'lucide-react';

interface DeltaChipProps {
  value: string;
  direction?: 'up' | 'down';
  caption?: string;
}

/** Change against an earlier period, beside the figure it belongs to. */
export function DeltaChip({ value, direction = 'up', caption }: DeltaChipProps) {
  const positive = direction === 'up';
  const Arrow = positive ? ArrowUp : ArrowDown;
  const palette = positive ? { bg: 'var(--success-tint)', fg: 'var(--success)' } : { bg: 'var(--danger-tint)', fg: 'var(--danger)' };

  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
      <span
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 3,
          height: 24,
          padding: '0 8px',
          borderRadius: 6,
          background: palette.bg,
          color: palette.fg,
          fontSize: 13,
          fontWeight: 600,
          lineHeight: 1,
        }}
      >
        <Arrow size={12} strokeWidth={2.5} />
        {value}
      </span>
      {caption && (
        <span style={{ fontSize: 14, color: 'var(--text-muted)' }}>{caption}</span>
      )}
    </span>
  );
}
