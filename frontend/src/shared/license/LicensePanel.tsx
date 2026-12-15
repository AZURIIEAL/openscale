import { useState } from 'react';
import { Panel } from '@/shared/design-system/Panel';
import { RunButton } from '@/shared/design-system/RunButton';
import { useIsDemo, useSession } from '@/shared/auth/useAuth';
import { apiErrorMessage } from '@/shared/auth/rules';
import { useInstallLicense, useLicense } from './useLicense';
import { licenseNotice, seatSummary } from './rules';

/** Settings: the install's plan and paid seats; instance admins install a key. */
export function LicensePanel() {
  const { data: lic } = useLicense();
  const { user } = useSession();
  const demo = useIsDemo();
  const install = useInstallLicense();
  const [key, setKey] = useState('');
  if (!lic) return null;
  const notice = licenseNotice(lic);
  const warn = lic.status === 'grace' || lic.status === 'expired' || (lic.daysLeft !== undefined && lic.daysLeft <= 30 && lic.status === 'active');

  return (
    <Panel>
      <header>
        <h3 style={{ margin: 0, fontSize: 18, fontWeight: 700, letterSpacing: '-0.015em', color: 'var(--text-heading)' }}>License</h3>
        <p style={{ margin: '6px 0 0', fontSize: 14, color: 'var(--text-muted)' }}>
          Paid seats are people with a role of editor or above, across the install. Viewers are free.
        </p>
      </header>
      <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[13.5px]" style={{ margin: '16px 0 0' }}>
        <dt style={{ color: 'var(--text-muted)' }}>Plan</dt>
        <dd className="m-0 font-semibold capitalize" style={{ color: 'var(--text-heading)' }}>{lic.plan}</dd>
        {lic.customer && (
          <>
            <dt style={{ color: 'var(--text-muted)' }}>Licensed to</dt>
            <dd className="m-0" style={{ color: 'var(--text-body)' }}>{lic.customer}</dd>
          </>
        )}
        <dt style={{ color: 'var(--text-muted)' }}>Seats</dt>
        <dd className="m-0" style={{ color: 'var(--text-body)' }}>{seatSummary(lic)}</dd>
        {lic.expiresAt && (
          <>
            <dt style={{ color: 'var(--text-muted)' }}>Ends</dt>
            <dd className="m-0" style={{ color: 'var(--text-body)' }}>{new Date(lic.expiresAt).toLocaleDateString()}</dd>
          </>
        )}
        {lic.features.length > 0 && (
          <>
            <dt style={{ color: 'var(--text-muted)' }}>Includes</dt>
            <dd className="m-0" style={{ color: 'var(--text-body)' }}>{lic.features.join(', ')}</dd>
          </>
        )}
      </dl>
      {notice && (
        <p className="m-0 mt-3 text-[13px]" style={{ color: warn ? 'var(--status-warn, #b45309)' : 'var(--text-muted)' }}>
          {notice}
        </p>
      )}
      {user.isInstanceAdmin && !demo && (
        <form
          className="mt-4 flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            install.mutate(key.trim(), { onSuccess: () => setKey('') });
          }}
        >
          <textarea
            aria-label="License key"
            className="os-well os-font-mono min-h-[64px] w-full resize-y rounded-lg p-3 text-[12px]"
            style={{ color: 'var(--text-heading)' }}
            placeholder="Paste a license key (osl1.…)"
            value={key}
            onChange={(e) => setKey(e.target.value)}
          />
          {install.isError && (
            <span className="text-[12.5px]" style={{ color: 'var(--status-crit, #dc2626)' }}>
              {apiErrorMessage(install.error)}
            </span>
          )}
          <div>
            <RunButton type="submit" disabled={!key.trim() || install.isPending}>
              {install.isPending ? 'Installing…' : 'Install license'}
            </RunButton>
          </div>
        </form>
      )}
    </Panel>
  );
}
