import type { ReactNode } from 'react';

interface PanelHeaderProps {
  title: ReactNode;
  intro?: ReactNode;
  /** Buttons on the right; they wrap below the title when space is short. */
  children?: ReactNode;
}

/** A panel's title, one line about it, and its actions. */
export function PanelHeader({ title, intro, children }: PanelHeaderProps) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
      <div className={`min-w-0 flex-1 ${intro ? 'basis-56' : ''}`}>
        <h2 className="os-heading m-0">{title}</h2>
        {intro && (
          <p className="m-0 mt-1 max-w-[75ch]" style={{ color: 'var(--text-muted)' }}>
            {intro}
          </p>
        )}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}
