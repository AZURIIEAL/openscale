import type { ReactNode } from 'react';
import { Panel } from '@/shared/design-system/Panel';

interface ChartPanelProps {
  title: string;
  /** Icon buttons on the right of the title. */
  actions?: ReactNode;
  children: ReactNode;
}

/** The frame around one chart on Dashboards. */
export function ChartPanel({ title, actions, children }: ChartPanelProps) {
  return (
    <Panel className="flex min-w-0 flex-col gap-3">
      <div className="flex items-start justify-between gap-3">
        <h2 className="os-heading m-0 min-w-0 pt-1" style={{ overflowWrap: 'anywhere' }}>
          {title}
        </h2>
        {actions && <div className="-mr-2 flex flex-none">{actions}</div>}
      </div>
      <div className="min-w-0">{children}</div>
    </Panel>
  );
}
