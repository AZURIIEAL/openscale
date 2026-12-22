import { Link } from 'react-router-dom';
import { Bell, CircleAlert, Lightbulb } from 'lucide-react';
import { usePopover } from './usePopover';

export interface NotificationItem {
  id: string;
  kind: 'failure' | 'suggestion';
  title: string;
  detail: string;
  /** ISO time it happened. */
  at: string;
  path: string;
  navState?: unknown;
}

export interface NotificationsMenuProps {
  items: NotificationItem[];
  /** Undefined outside a project, where there is nothing to list. */
  projectName?: string;
  /** Something arrived since the menu was last opened. */
  unseen: boolean;
  /** The list could not be refreshed. */
  failed: boolean;
  markSeen: () => void;
}

function when(iso: string): string {
  const date = new Date(iso);
  const time = date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  if (date.toDateString() === new Date().toDateString()) return time;
  return `${date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}, ${time}`;
}

/** The bell: failed runs and undecided suggestions in this project. */
export function NotificationsMenu({ items, projectName, unseen, failed, markSeen }: NotificationsMenuProps) {
  const { open, setOpen, containerRef, buttonRef } = usePopover();
  return (
    <div ref={containerRef} className="flex-none sm:relative">
      <button
        ref={buttonRef}
        type="button"
        className="os-icon-btn relative"
        aria-label={unseen ? 'Notifications, new' : 'Notifications'}
        aria-expanded={open}
        onClick={() => {
          if (!open) markSeen();
          setOpen(!open);
        }}
      >
        <Bell size={18} strokeWidth={1.75} aria-hidden="true" />
        {unseen && (
          <span aria-hidden="true" className="absolute right-[8px] top-[7px] h-2 w-2 rounded-full" style={{ background: 'var(--danger)', boxShadow: '0 0 0 2px var(--canvas)' }} />
        )}
      </button>
      {open && (
        <div className="os-popover absolute inset-x-4 top-14 sm:inset-x-auto sm:right-0 sm:top-11 sm:w-[360px]">
          <h2 className="os-heading m-0 px-2.5 pb-1.5 pt-2">Notifications</h2>
          {failed && (
            <p className="m-0 px-2.5 pb-2 text-[13px]" style={{ color: 'var(--danger)' }}>
              Could not refresh. This list may be out of date.
            </p>
          )}
          {items.length === 0 ? (
            !failed && (
              <p className="m-0 px-2.5 pb-2.5 text-[13px]" style={{ color: 'var(--text-muted)' }}>
                {projectName
                  ? `Nothing needs you in ${projectName}. Failed runs and suggestions show up here.`
                  : 'Open a project to see its failed runs and suggestions.'}
              </p>
            )
          ) : (
            <ul className="m-0 max-h-[min(420px,60dvh)] list-none overflow-y-auto p-0">
              {items.map((n) => {
                const Icon = n.kind === 'failure' ? CircleAlert : Lightbulb;
                return (
                  <li key={n.id}>
                    <Link to={n.path} state={n.navState} className="os-menu-item" style={{ alignItems: 'flex-start' }} onClick={() => setOpen(false)}>
                      <Icon size={17} strokeWidth={1.75} aria-hidden="true" style={{ marginTop: 2, color: n.kind === 'failure' ? 'var(--danger)' : undefined }} />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-baseline justify-between gap-3">
                          <span className="truncate font-medium" style={{ color: 'var(--text-heading)' }}>
                            {n.title}
                          </span>
                          <time dateTime={n.at} className="os-tabular-nums flex-none text-[12px]" style={{ color: 'var(--text-muted)' }}>
                            {when(n.at)}
                          </time>
                        </span>
                        <span className="line-clamp-2 text-[13px]" style={{ color: 'var(--text-muted)' }}>
                          {n.detail}
                        </span>
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
