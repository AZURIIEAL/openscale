import { useNavigate } from 'react-router-dom';
import { LogOut, SlidersHorizontal, UserRound, Users, type LucideIcon } from 'lucide-react';
import { usePopover } from './usePopover';
import { Avatar } from '@/shared/design-system/Avatar';
import { Toggle } from '@/shared/design-system/Toggle';
import { InfrastructureIcon } from '@/shared/design-system';
import { useThemeStore } from '@/app/theme-store';
import { useIsDemo, useLogout, useSession } from '@/shared/auth/useAuth';
import { roleLabel } from '@/shared/auth/rules';
import { useCurrentProject } from '@/shared/project/useCurrentProject';

/**
 * The account chip's dropdown: who is signed in, their role in the current
 * project's organization (or their first), and links to Account, Members,
 * Settings and Infrastructure, plus sign-out. The dark-mode toggle reads and
 * writes the same useThemeStore state as the Settings screen.
 */
export function AccountMenu() {
  const navigate = useNavigate();
  const { user, orgs } = useSession();
  const { project } = useCurrentProject();
  const logout = useLogout();
  const demo = useIsDemo();
  const accountName = user.name || user.email;
  const org = orgs.find((o) => o.id === project?.orgId) ?? orgs[0];
  const accountRole = (demo ? 'Demo · ' : '') + (org ? `${roleLabel(project?.role ?? org.role)} · ${org.name}` : user.isInstanceAdmin ? 'Instance admin' : 'No organization');
  const { open, setOpen, containerRef, buttonRef } = usePopover();
  const themeOverride = useThemeStore((s) => s.themeOverride);
  const setDark = useThemeStore((s) => s.setDark);

  function go(path: string) {
    setOpen(false);
    navigate(path);
  }

  return (
    <div ref={containerRef} className="relative flex-none">
      <button ref={buttonRef} type="button" aria-label={`Account: ${accountName}`} aria-expanded={open} className="flex cursor-pointer rounded-full" onClick={() => setOpen(!open)}>
        <Avatar name={accountName} size={32} />
      </button>

      {open && (
        <div className="os-popover absolute right-0 top-11 w-[264px]">
          <div className="flex items-center gap-3 px-2.5 pb-1.5 pt-2">
            <Avatar name={accountName} size={36} />
            <div className="min-w-0">
              <div className="truncate font-semibold" style={{ color: 'var(--text-heading)' }}>
                {accountName}
              </div>
              <div className="truncate text-[13px]" style={{ color: 'var(--text-muted)' }}>
                {accountRole}
              </div>
            </div>
          </div>
          <div className="os-divider" />
          <MenuItem icon={UserRound} label="Account and API tokens" onClick={() => go('/account')} />
          <MenuItem icon={Users} label="Members" onClick={() => go('/members')} />
          <MenuItem icon={SlidersHorizontal} label="Appearance settings" onClick={() => go('/connections')} />
          <MenuItem icon={InfrastructureIcon} label="System health" onClick={() => go('/infrastructure')} />
          <div className="os-divider" />
          <div className="flex min-h-9 items-center justify-between px-2.5">
            <span>Dark mode</span>
            <Toggle checked={themeOverride === 'dark'} onChange={setDark} label="Dark mode" />
          </div>
          <div className="os-divider" />
          <MenuItem
            icon={LogOut}
            label={logout.isPending ? 'Signing out…' : 'Sign out'}
            onClick={() => logout.mutate(undefined, { onSettled: () => navigate('/', { replace: true }) })}
          />
        </div>
      )}
    </div>
  );
}

function MenuItem({ icon: Icon, label, onClick }: { icon: LucideIcon; label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="os-menu-item">
      <Icon size={17} strokeWidth={1.75} aria-hidden="true" />
      {label}
    </button>
  );
}
