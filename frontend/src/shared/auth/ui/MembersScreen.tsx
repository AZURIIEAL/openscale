import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Trash2, UserMinus } from 'lucide-react';
import { Button } from '@/shared/design-system/Button';
import { CopyBlock } from '@/shared/design-system/CopyBlock';
import { Field } from '@/shared/design-system/Field';
import { IconButton } from '@/shared/design-system/IconButton';
import { Empty, Loading, Notice } from '@/shared/design-system/Notice';
import { Panel } from '@/shared/design-system/Panel';
import { PanelHeader } from '@/shared/design-system/PanelHeader';
import { RunButton } from '@/shared/design-system/RunButton';
import { useProjectsList } from '@/shared/project/useProjects';
import { useProjectStore } from '@/shared/project/projectStore';
import { authGateway } from '../httpAuthGateway';
import { useIsDemo, useSession } from '../useAuth';
import type { Org, Role } from '../entities';
import { ROLE_HINTS, allowed, apiErrorMessage, assignableRoles, canChangeMember, inviteUrl, resetUrl, roleLabel } from '../rules';
import { FormError } from './AuthFrame';
import { formatDate, inputClass } from './formStyles';
import { useLicense, useRefreshLicense } from '@/shared/license/useLicense';
import { seatSummary, seatsFull } from '@/shared/license/rules';

/** The org the members screen opens on: the last-used project's. */
function useDefaultOrgId(orgs: Org[]): string {
  const { data: projects } = useProjectsList();
  const last = useProjectStore((s) => s.lastProjectSlug);
  return projects?.find((p) => p.slug === last)?.orgId ?? orgs[0]?.id ?? '';
}

/** A secret link to pass on by hand; the stack sends no email. */
function LinkBox({ label, url, onClose }: { label: string; url: string; onClose: () => void }) {
  return (
    <div className="flex flex-col items-start gap-2">
      <div className="w-full">
        <CopyBlock label={label} text={url} copyLabel="Copy link" />
      </div>
      <Button size="sm" onClick={onClose}>
        Done
      </Button>
    </div>
  );
}

/** "Members" with the organization beside it, since the screen has one of
 * each section per organization. */
function OrgTitle({ title, org }: { title: string; org: Org }) {
  return (
    <>
      {title} <span style={{ color: 'var(--text-muted)', fontWeight: 400 }}>{org.name}</span>
    </>
  );
}

/** /members -- who belongs to an organization, with which role, plus
 * invitations, password-reset links and the audit log. */
export function MembersScreen() {
  const { user, orgs } = useSession();
  const defaultOrgId = useDefaultOrgId(orgs);
  const [picked, setPicked] = useState('');
  const org = orgs.find((o) => o.id === (picked || defaultOrgId)) ?? orgs[0];
  const demo = useIsDemo();

  if (!org) {
    return (
      <Panel className="max-w-4xl p-5">
        <Empty title="No organization yet">Ask an admin for an invitation link; opening it adds you.</Empty>
      </Panel>
    );
  }

  return (
    <div className="flex max-w-4xl flex-col gap-5">
      {orgs.length > 1 && (
        <Field label="Organization" className="max-w-xs">
          <select className={inputClass} value={org.id} onChange={(e) => setPicked(e.target.value)}>
            {orgs.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </Field>
      )}
      <MembersPanel org={org} selfId={user.id} />
      {allowed(org.role, 'manage_members') && !demo && <InvitationsPanel org={org} />}
      {allowed(org.role, 'manage_members') && <AuditPanel org={org} />}
    </div>
  );
}

function MembersPanel({ org, selfId }: { org: Org; selfId: string }) {
  const queryClient = useQueryClient();
  const key = ['orgs', org.id, 'members'];
  const members = useQuery({ queryKey: key, queryFn: () => authGateway.listMembers(org.id) });
  const refreshLicense = useRefreshLicense();
  const refresh = () => {
    refreshLicense();
    return queryClient.invalidateQueries({ queryKey: key });
  };
  const [link, setLink] = useState<{ email: string; url: string } | null>(null);
  const demo = useIsDemo();

  const update = useMutation({ mutationFn: (v: { userId: string; role: Role }) => authGateway.updateMember(org.id, v.userId, v.role), onSettled: refresh });
  const remove = useMutation({ mutationFn: (userId: string) => authGateway.removeMember(org.id, userId), onSettled: refresh });
  const reset = useMutation({
    mutationFn: (m: { userId: string; email: string }) => authGateway.resetLink(org.id, m.userId),
    onSuccess: (l, m) => setLink({ email: m.email, url: resetUrl(window.location.origin, l.token) }),
  });
  const err = [update, remove, reset].find((m) => m.isError)?.error;

  return (
    <Panel className="flex flex-col gap-4 p-5">
      <PanelHeader title={<OrgTitle title="Members" org={org} />}
        intro={`Your role here: ${roleLabel(org.role)}. Roles apply to every project in the organization.${demo ? ' In the demo, memberships can’t be changed.' : ''}`}
      />
      {link && <LinkBox label={`Password-reset link for ${link.email} (valid 24 hours, works once). Send it to them.`} url={link.url} onClose={() => setLink(null)} />}
      <FormError message={err ? apiErrorMessage(err) : ''} />
      {members.isLoading && <Loading>Loading members</Loading>}
      {members.isError && <Notice>Couldn’t load the members. {apiErrorMessage(members.error)}</Notice>}
      {members.data && <div className="os-table-frame"><table className="os-table">
        <thead>
          <tr>
            <th>Member</th>
            <th>Role</th>
            <th>Last sign-in</th>
            <th>
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {members.data.map((m) => {
            const self = m.userId === selfId;
            const roles = assignableRoles(org.role).filter((r) => canChangeMember(org.role, m.role, r));
            const editable = !demo && !self && roles.length > 0 && canChangeMember(org.role, m.role, m.role);
            return (
              <tr key={m.userId}>
                <td>
                  <div className="font-semibold" style={{ color: 'var(--text-heading)' }}>
                    {m.name} {self && <span className="font-normal" style={{ color: 'var(--text-muted)' }}>(you)</span>}
                  </div>
                  <div className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
                    {m.email}
                    {m.disabled ? ' (disabled)' : ''}
                  </div>
                </td>
                <td>
                  {editable ? (
                    <select
                      aria-label={`Role of ${m.email}`}
                      className="os-field os-field-sm"
                      value={m.role}
                      disabled={update.isPending}
                      onChange={(e) => update.mutate({ userId: m.userId, role: e.target.value as Role })}
                    >
                      {roles.map((r) => (
                        <option key={r} value={r}>
                          {roleLabel(r)}
                        </option>
                      ))}
                    </select>
                  ) : (
                    roleLabel(m.role)
                  )}
                </td>
                <td>{m.lastLoginAt ? formatDate(m.lastLoginAt) : 'never'}</td>
                <td>
                  <div className="flex justify-end gap-1">
                    {editable && (
                      <IconButton
                        label={`Create a password-reset link for ${m.email}`}
                        disabled={reset.isPending}
                        onClick={() => reset.mutate({ userId: m.userId, email: m.email })}
                      >
                        <KeyRound size={16} strokeWidth={1.75} />
                      </IconButton>
                    )}
                    {(editable || (self && !demo)) && (
                      <IconButton
                        label={self ? `Leave ${org.name}` : `Remove ${m.email} from ${org.name}`}
                        disabled={remove.isPending}
                        onClick={() => {
                          const q = self ? `Leave ${org.name}? You lose access to its projects.` : `Remove ${m.email} from ${org.name}?`;
                          if (window.confirm(q)) remove.mutate(m.userId);
                        }}
                      >
                        <UserMinus size={16} strokeWidth={1.75} />
                      </IconButton>
                    )}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table></div>}
    </Panel>
  );
}

function InvitationsPanel({ org }: { org: Org }) {
  const queryClient = useQueryClient();
  const key = ['orgs', org.id, 'invitations'];
  const invitations = useQuery({ queryKey: key, queryFn: () => authGateway.listInvitations(org.id) });
  const refreshLicense = useRefreshLicense();
  const refresh = () => {
    refreshLicense();
    return queryClient.invalidateQueries({ queryKey: key });
  };
  const roles = assignableRoles(org.role);
  const lic = useLicense().data;
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('viewer');
  const [link, setLink] = useState<{ email: string; url: string } | null>(null);
  const invite = useMutation({
    mutationFn: () => authGateway.invite(org.id, email.trim(), role),
    onSuccess: (inv) => {
      setLink({ email: inv.email, url: inviteUrl(window.location.origin, inv.token) });
      setEmail('');
      void refresh();
    },
  });
  const revoke = useMutation({ mutationFn: (id: string) => authGateway.revokeInvitation(org.id, id), onSettled: refresh });

  return (
    <Panel className="flex flex-col gap-4 p-5">
      <PanelHeader title={<OrgTitle title="Invite people" org={org} />} intro="An invitation is a link valid for 7 days. OpenScale doesn’t send email; copy the link and send it yourself." />
      {lic && (
        <Notice tone={seatsFull(lic) ? 'warning' : 'info'}>
          {seatSummary(lic)} on the {lic.plan} plan{seatsFull(lic) ? ': invite more people as viewers, which are free' : '; viewers are free'}.
        </Notice>
      )}
      {link && <LinkBox label={`Invitation for ${link.email}. Send it to them.`} url={link.url} onClose={() => setLink(null)} />}
      <form
        className="flex flex-wrap items-start gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (email.trim()) invite.mutate();
        }}
      >
        <Field label="Email" className="flex-1 basis-56">
          <input className={inputClass} type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@company.com" />
        </Field>
        <Field label="Role" hint={`${ROLE_HINTS[role]}.`} className="flex-1 basis-56">
          <select className={inputClass} value={role} onChange={(e) => setRole(e.target.value as Role)}>
            {roles.map((r) => (
              <option key={r} value={r}>
                {roleLabel(r)}
              </option>
            ))}
          </select>
        </Field>
        <RunButton type="submit" className="sm:mt-[25px]" disabled={invite.isPending || !email.trim()}>
          Create invitation
        </RunButton>
      </form>
      <FormError message={invite.isError ? apiErrorMessage(invite.error) : revoke.isError ? apiErrorMessage(revoke.error) : ''} />
      {(invitations.data ?? []).length > 0 && (
        <div>
          <h3 className="os-label m-0">Waiting to be accepted</h3>
          <ul className="m-0 flex list-none flex-col p-0">
            {invitations.data!.map((inv) => (
              <li key={inv.id} className="flex items-center justify-between gap-2 py-1.5" style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  {inv.email}{' '}
                  <span className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
                    {roleLabel(inv.role)}, expires {formatDate(inv.expiresAt)}
                  </span>
                </span>
                <IconButton label={`Revoke the invitation for ${inv.email}`} disabled={revoke.isPending} onClick={() => revoke.mutate(inv.id)}>
                  <Trash2 size={16} strokeWidth={1.75} />
                </IconButton>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Panel>
  );
}

function AuditPanel({ org }: { org: Org }) {
  const audit = useQuery({ queryKey: ['orgs', org.id, 'audit'], queryFn: () => authGateway.audit(org.id) });
  return (
    <Panel className="flex flex-col gap-4 p-5">
      <PanelHeader title={<OrgTitle title="Audit log" org={org} />} intro="Sign-ins, membership changes and project changes in this organization." />
      {audit.isLoading && <Loading>Loading the audit log</Loading>}
      {audit.isError && <Notice>Couldn’t load the audit log. {apiErrorMessage(audit.error)}</Notice>}
      {audit.data?.length === 0 && (
        <p className="m-0" style={{ color: 'var(--text-muted)' }}>
          Nothing recorded yet.
        </p>
      )}
      {(audit.data?.length ?? 0) > 0 && (
        <div className="os-table-frame max-h-96 overflow-y-auto" tabIndex={0} role="region" aria-label="Audit log">
          <table className="os-table os-table-compact">
            <thead>
              <tr>
                <th>When</th>
                <th>Who</th>
                <th>What</th>
                <th>On</th>
              </tr>
            </thead>
            <tbody>
              {audit.data!.map((e, i) => (
                <tr key={i}>
                  <td className="whitespace-nowrap" style={{ color: 'var(--text-muted)' }}>
                    {new Date(e.at).toLocaleString()}
                  </td>
                  <td>{e.userEmail || '—'}</td>
                  <td className="os-font-mono text-[12px]">{e.action}</td>
                  <td>{e.target}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
