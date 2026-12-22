import { CircleAlert, CircleCheck, Info, TriangleAlert, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { Spinner } from './Spinner';

type NoticeTone = 'danger' | 'warning' | 'success' | 'info';

const ICONS: Record<NoticeTone, LucideIcon> = { danger: CircleAlert, warning: TriangleAlert, success: CircleCheck, info: Info };

/** One message in the page: what went wrong, or that something worked. */
export function Notice({ tone = 'danger', children }: { tone?: NoticeTone; children: ReactNode }) {
  const Icon = ICONS[tone];
  return (
    <div className="os-notice" role={tone === 'danger' ? 'alert' : 'status'} style={{ color: tone === 'info' ? 'var(--text-muted)' : `var(--${tone})` }}>
      <Icon size={15} strokeWidth={1.75} aria-hidden="true" />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

export function Loading({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-center gap-2" role="status" style={{ color: 'var(--text-muted)' }}>
      <Spinner /> {children}
    </div>
  );
}

/** Nothing here yet: what would be here, and how to start. */
export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="os-empty">
      <div>
        <p className="m-0 font-semibold" style={{ color: 'var(--text-heading)' }}>
          {title}
        </p>
        {children && (
          <p className="m-0 mt-1" style={{ color: 'var(--text-muted)' }}>
            {children}
          </p>
        )}
      </div>
      {action}
    </div>
  );
}
