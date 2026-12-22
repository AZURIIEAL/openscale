import { useState } from 'react';
import { Field } from '@/shared/design-system/Field';
import { Notice } from '@/shared/design-system/Notice';
import { Panel } from '@/shared/design-system/Panel';
import { PanelHeader } from '@/shared/design-system/PanelHeader';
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
    <Panel className="flex flex-col gap-4 p-5">
      <PanelHeader title="License" intro="Paid seats are people with a role of editor or above, across the install. Viewers are free." />
      <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-1.5">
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
      {notice && <Notice tone={warn ? 'warning' : 'info'}>{notice}</Notice>}
      {user.isInstanceAdmin && !demo && (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            install.mutate(key.trim(), { onSuccess: () => setKey('') });
          }}
        >
          <Field label="License key">
            <textarea
              className="os-field os-font-mono min-h-[72px] w-full resize-y"
              placeholder="Paste a license key (osl1.…)"
              value={key}
              onChange={(e) => setKey(e.target.value)}
            />
          </Field>
          {install.isError && <Notice>{apiErrorMessage(install.error)}</Notice>}
          {install.isSuccess && !key && <Notice tone="success">License installed.</Notice>}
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
