import { useEffect, useRef } from 'react';
import { Link, NavLink, useParams } from 'react-router-dom';
import { X } from 'lucide-react';
import { NAV_ENTRIES, navHref, type NavEntry } from './navigation';
import { Wordmark } from './Wordmark';
import { Led } from '@/shared/design-system/Led';
import type { Status } from '@/shared/types/status';

interface SidebarProps {
  /** Service health for the footer, supplied by app/AppShellContainer. */
  servicesUp: number;
  servicesTotal: number;
  overallStatus: Status;
  /** Below `lg` the sidebar is a drawer these control; from `lg` up it is
   * always visible. */
  isOpen: boolean;
  onClose: () => void;
}

const projectEntries = NAV_ENTRIES.filter((e) => e.scope === 'project');
const systemEntries = NAV_ENTRIES.filter((e) => e.scope === 'system' && !e.hidden);

export function Sidebar({ servicesUp, servicesTotal, overallStatus, isOpen, onClose }: SidebarProps) {
  // Undefined on system screens, where project links fall back to `/` and
  // its last-used redirect.
  const { projectSlug } = useParams<{ projectSlug: string }>();
  const closeRef = useRef<HTMLButtonElement>(null);

  // The drawer takes focus while open and gives it back when it closes.
  useEffect(() => {
    if (!isOpen) return;
    const opener = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      opener?.focus();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  return (
    <>
      {isOpen && <div className="fixed inset-0 z-40 lg:hidden" style={{ background: 'var(--scrim)' }} onClick={onClose} aria-hidden="true" />}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-[260px] flex-none flex-col overflow-y-auto px-3 pb-4 pt-5 transition-[translate,visibility] duration-200 ease-out motion-reduce:transition-none lg:visible lg:sticky lg:top-0 lg:h-[calc(100dvh/var(--ui-scale))] lg:w-[var(--rail-width)] lg:translate-x-0 ${
          isOpen ? 'visible translate-x-0' : 'invisible -translate-x-full'
        }`}
        style={{ background: 'var(--surface-rail)' }}
      >
        <div className="flex min-h-9 items-center justify-between pb-4 pl-2.5">
          <Link to={navHref(projectEntries[0], projectSlug)} aria-label="OpenScale, home" className="rounded-sm no-underline" onClick={onClose}>
            <Wordmark />
          </Link>
          <button ref={closeRef} type="button" aria-label="Close menu" className="os-icon-btn lg:hidden" onClick={onClose}>
            <X size={18} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>

        <nav aria-label="Project" className="flex flex-col gap-0.5">
          {projectEntries.map((entry) => (
            <NavItemLink key={entry.path} entry={entry} projectSlug={projectSlug} onNavigate={onClose} />
          ))}
        </nav>
        <div className="os-label px-2.5 pb-1.5 pt-6" id="nav-system">
          System
        </div>
        <nav aria-labelledby="nav-system" className="flex flex-col gap-0.5">
          {systemEntries.map((entry) => (
            <NavItemLink key={entry.path} entry={entry} projectSlug={projectSlug} onNavigate={onClose} />
          ))}
        </nav>

        <div className="mt-auto flex items-center gap-2.5 px-2.5 pt-6 text-[13px]" style={{ color: 'var(--text-muted)' }}>
          <Led status={overallStatus} label={overallStatus === 'good' ? 'Healthy' : overallStatus === 'warn' ? 'Degraded' : 'Down'} />
          <span className="os-tabular-nums">
            {servicesUp} of {servicesTotal} services up
          </span>
        </div>
      </aside>
    </>
  );
}

function NavItemLink({ entry, projectSlug, onNavigate }: { entry: NavEntry; projectSlug: string | undefined; onNavigate: () => void }) {
  const Icon = entry.icon;
  return (
    <NavLink to={navHref(entry, projectSlug)} end={entry.path === ''} onClick={onNavigate} className="os-nav-item">
      <Icon size={17} strokeWidth={1.75} aria-hidden="true" className="flex-none" />
      {entry.label}
    </NavLink>
  );
}
