import { useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { findNavEntry } from './navigation';
import { Sidebar } from './Sidebar';
import { TopBar } from './TopBar';
import type { NotificationsMenuProps } from './NotificationsMenu';
import type { Status } from '@/shared/types/status';

interface AppShellProps {
  servicesUp: number;
  servicesTotal: number;
  systemStatus: Status;
  notifications: NotificationsMenuProps;
}

/**
 * Sidebar, top bar and the routed screen. Everything it shows is a prop,
 * supplied by app/AppShellContainer; its only state is whether the sidebar
 * drawer is open on narrow screens.
 */
export function AppShell({ servicesUp, servicesTotal, systemStatus, notifications }: AppShellProps) {
  const [navOpen, setNavOpen] = useState(false);
  const subtitle = findNavEntry(useLocation().pathname)?.subtitle;
  return (
    <div className="flex min-h-[calc(100dvh/var(--ui-scale))]">
      <a href="#main" className="os-run-btn fixed left-3 top-3 z-[60] -translate-y-20 focus:translate-y-0">
        Skip to content
      </a>
      <Sidebar servicesUp={servicesUp} servicesTotal={servicesTotal} overallStatus={systemStatus} isOpen={navOpen} onClose={() => setNavOpen(false)} />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar
          systemStatus={systemStatus}
          systemStatusLabel={`${servicesUp} of ${servicesTotal} services healthy`}
          notifications={notifications}
          navOpen={navOpen}
          onOpenMenu={() => setNavOpen(true)}
        />
        <main id="main" tabIndex={-1} className="min-w-0 flex-1 px-4 pb-10 pt-5 outline-none sm:px-7 sm:pt-6">
          {subtitle && (
            <p className="m-0 mb-4" style={{ color: 'var(--text-muted)' }}>
              {subtitle}
            </p>
          )}
          <Outlet />
        </main>
      </div>
    </div>
  );
}
