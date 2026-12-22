import type { LucideIcon } from 'lucide-react';

interface StatCardProps {
  label: string;
  value: string;
  icon?: LucideIcon;
}

/** One headline figure and what it counts. */
export function StatCard({ label, value, icon: Icon }: StatCardProps) {
  return (
    <div className="os-panel-sm flex items-center justify-between gap-3">
      <div className="min-w-0">
        <div className="os-tabular-nums truncate" style={{ fontSize: 24, lineHeight: 1.25, letterSpacing: '-0.02em', fontWeight: 600, color: 'var(--text-heading)' }}>
          {value}
        </div>
        <div className="os-label">{label}</div>
      </div>
      {Icon && <Icon size={18} strokeWidth={1.75} aria-hidden="true" style={{ flex: 'none', color: 'var(--text-subtle)' }} />}
    </div>
  );
}
