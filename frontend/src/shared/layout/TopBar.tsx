import { Link, useLocation } from 'react-router-dom';
import { Menu } from 'lucide-react';
import { findNavEntry } from './navigation';
import { ProjectSwitcher } from '@/shared/project/ProjectSwitcher';
import { SearchBar } from './SearchBar';
import { AccountMenu } from './AccountMenu';
import { NotificationsMenu, type NotificationsMenuProps } from './NotificationsMenu';
import { Led } from '@/shared/design-system/Led';
import type { Status } from '@/shared/types/status';

interface TopBarProps {
  systemStatus: Status;
  systemStatusLabel: string;
  notifications: NotificationsMenuProps;
  navOpen: boolean;
  onOpenMenu: () => void;
}

const STATUS_MESSAGE: Record<Status, string> = {
  good: 'All systems normal',
  warn: 'Degraded',
  crit: 'Incident',
};

/**
 * Screen title, project picker, search, system status, notifications and
 * account. The title comes from the matching NAV_ENTRIES row, as the
 * sidebar's labels do. On phones the project picker
 * takes a second row.
 */
export function TopBar({ systemStatus, systemStatusLabel, notifications, navOpen, onOpenMenu }: TopBarProps) {
  const { pathname } = useLocation();
  const entry = findNavEntry(pathname);
  const title = entry?.label ?? (pathname === '/projects/new' ? 'New project' : 'OpenScale');

  return (
    <header className="relative border-b" style={{ borderColor: 'var(--border-subtle)' }}>
      <div className="flex min-h-[var(--topbar-height)] flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5 sm:flex-nowrap sm:px-7">
        <button type="button" aria-label="Open menu" aria-expanded={navOpen} className="os-icon-btn -ml-1.5 lg:hidden" onClick={onOpenMenu}>
          <Menu size={19} strokeWidth={1.75} aria-hidden="true" />
        </button>
        <h1 className="os-heading m-0 min-w-0 flex-1 truncate sm:flex-none">{title}</h1>
        <div className="order-last w-full min-w-0 sm:order-none sm:w-auto sm:flex-initial">
          <ProjectSwitcher />
        </div>
        <SearchBar />
        <Link
          to="/infrastructure"
          title={systemStatusLabel}
          className="hidden flex-none items-center gap-2 rounded-md px-1.5 py-1 text-[13px] no-underline hover:underline md:flex"
          style={{ color: 'var(--text-muted)' }}
        >
          <Led status={systemStatus} label="System status" />
          <span className="sr-only xl:not-sr-only">{STATUS_MESSAGE[systemStatus]}</span>
        </Link>
        <NotificationsMenu {...notifications} />
        <AccountMenu />
      </div>
    </header>
  );
}
