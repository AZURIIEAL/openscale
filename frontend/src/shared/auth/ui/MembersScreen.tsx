import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Link2, Trash2, UserMinus } from 'lucide-react';
import { Panel } from '@/shared/design-system/Panel';
import { RunButton } from '@/shared/design-system/RunButton';
import { useProjectsList } from '@/shared/project/useProjects';
import { useProjectStore } from '@/shared/project/projectStore';
import { authGateway } from '../httpAuthGateway';
import { useIsDemo, useSession } from '../useAuth';
import type { Org, Role } from '../entities';
import { ROLE_HINTS, allowed, apiErrorMessage, assignableRoles, canChangeMember, inviteUrl, resetUrl, roleLabel } from '../rules';
import { FormError } from './AuthFrame';
import { SectionTitle } from './AccountScreen';
import { formatDate, inputClass, inputStyle } from './formStyles';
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
    <div className="os-well flex flex-col gap-2 rounded-lg p-3">
      <span className="text-[12.5px]" style={{ color: 'var(--text-muted)' }}>
        {label}
      </span>
      <div className="flex items-center gap-2">
        <code className="os-font-mono min-w-0 flex-1 break-all text-[12px]" style={{ color: 'var(--text-heading)' }}>
          {url}
        </code>
        <button type="button" className="os-icon-btn" aria-label="Copy link" onClick={() => void navigator.clipboard?.writeText(url)}>
          <Copy size={14} />
        </button>
      </div>
      <button type="button" className="self-start text-[12px] underline" style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)' }} onClick={onClose}>
        Done
      </button>
    </div>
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
      <Panel className="p-6 text-sm" style={{ color: 'var(--text-muted)' }}>
        You don’t belong to any organization yet.
      </Panel>
    );
  }

  return (
    <div className="flex max-w-4xl flex-col gap-5">
      {orgs.length > 1 && (
        <label className="flex items-center gap-2 text-[13px]" style={{ color: 'var(--text-muted)' }}>
          Organization
          <select className={`${inputClass} max-w-xs`} style={inputStyle} value={org.id} onChange={(e) => setPicked(e.target.value)}>
            {orgs.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </label>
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
    <Panel className="flex flex-col gap-3 p-6">
      <SectionTitle
        eyebrow={org.name}
        title="Members"
        intro={`Your role here: ${roleLabel(org.role)}. Roles apply to every project in the organization.${demo ? ' In the demo, memberships can’t be changed.' : ''}`}
      />
      {link && <LinkBox label={`Password-reset link for ${link.email} (valid 24 hours, works once). Send it to them.`} url={link.url} onClose={() => setLink(null)} />}
      <FormError message={err ? apiErrorMessage(err) : ''} />
      <table className="w-full text-[13px]" style={{ borderCollapse: 'collapse' }}>
        <thead>
          <tr className="os-font-mono text-left text-[10.5px] uppercase tracking-[0.06em]" style={{ color: 'var(--text-subtle)' }}>
            <th className="py-1.5 font-medium">Member</th>
            <th className="py-1.5 font-medium">Role</th>
            <th className="py-1.5 font-medium">Last sign-in</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {(members.data ?? []).map((m) => {
            const self = m.userId === selfId;
            const roles = assignableRoles(org.role).filter((r) => canChangeMember(org.role, m.role, r));
            const editable = !demo && !self && roles.length > 0 && canChangeMember(org.role, m.role, m.role);
            return (
              <tr key={m.userId} style={{ borderTop: '1px solid var(--border-subtle)', color: 'var(--text-body)' }}>
                <td className="py-2">
                  <div style={{ color: 'var(--text-heading)' }}>
                    {m.name} {self && <span style={{ color: 'var(--text-muted)' }}>(you)</span>}
                  </div>
                  <div className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
                    {m.email}
                    {m.disabled ? ' · disabled' : ''}
                  </div>
                </td>
                <td className="py-2">
                  {editable ? (
                    <select
                      aria-label={`Role of ${m.email}`}
                      className="os-well rounded-lg px-2 py-1 text-[12.5px]"
                      style={inputStyle}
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
                <td className="py-2">{formatDate(m.lastLoginAt)}</td>
                <td className="py-2">
                  <div className="flex justify-end gap-1">
                    {editable && (
                      <button
                        type="button"
                        className="os-icon-btn"
                        title="Create a password-reset link"
                        aria-label={`Password-reset link for ${m.email}`}
                        onClick={() => reset.mutate({ userId: m.userId, email: m.email })}
                      >
                        <Link2 size={14} />
                      </button>
                    )}
                    {(editable || (self && !demo)) && (
                      <button
                        type="button"
                        className="os-icon-btn"
                        title={self ? 'Leave the organization' : 'Remove from the organization'}
                        aria-label={self ? 'Leave organization' : `Remove ${m.email}`}
                        onClick={() => {
                          const q = self ? `Leave ${org.name}? You lose access to its projects.` : `Remove ${m.email} from ${org.name}?`;
                          if (window.confirm(q)) remove.mutate(m.userId);
                        }}
                      >
                        <UserMinus size={14} />
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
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
    <Panel className="flex flex-col gap-3 p-6">
      <SectionTitle eyebrow={org.name} title="Invite people" intro="An invitation is a link valid for 7 days. OpenScale doesn’t send email; copy the link and send it yourself." />
      {lic && (
        <span className="text-[12.5px]" style={{ color: seatsFull(lic) ? 'var(--status-warn, #b45309)' : 'var(--text-muted)' }}>
          {seatSummary(lic)} on the {lic.plan} plan{seatsFull(lic) ? ': invite more people as viewers, which are free' : '; viewers are free'}.
        </span>
      )}
      {link && <LinkBox label={`Invitation for ${link.email}:`} url={link.url} onClose={() => setLink(null)} />}
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (email.trim()) invite.mutate();
        }}
      >
        <label className="flex min-w-[220px] flex-1 flex-col gap-1">
          <span className="os-font-mono text-[10.5px] uppercase tracking-[0.06em]" style={{ color: 'var(--text-subtle)' }}>
            Email
          </span>
          <input className={inputClass} style={inputStyle} type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@company.com" />
        </label>
        <label className="flex flex-col gap-1">
          <span className="os-font-mono text-[10.5px] uppercase tracking-[0.06em]" style={{ color: 'var(--text-subtle)' }}>
            Role
          </span>
          <select className={inputClass} style={inputStyle} value={role} onChange={(e) => setRole(e.target.value as Role)} title={ROLE_HINTS[role]}>
            {roles.map((r) => (
              <option key={r} value={r}>
                {roleLabel(r)} — {ROLE_HINTS[r]}
              </option>
            ))}
          </select>
        </label>
        <RunButton type="submit" disabled={invite.isPending || !email.trim()}>
          Create invitation
        </RunButton>
      </form>
      <FormError message={invite.isError ? apiErrorMessage(invite.error) : ''} />
      {(invitations.data ?? []).length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-1 p-0 text-[13px]">
          {invitations.data!.map((inv) => (
            <li key={inv.id} className="flex items-center justify-between gap-2" style={{ color: 'var(--text-body)' }}>
              <span>
                {inv.email} <span style={{ color: 'var(--text-muted)' }}>· {roleLabel(inv.role)} · expires {formatDate(inv.expiresAt)}</span>
              </span>
              <button type="button" className="os-icon-btn" aria-label={`Revoke invitation for ${inv.email}`} title="Revoke" onClick={() => revoke.mutate(inv.id)}>
                <Trash2 size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function AuditPanel({ org }: { org: Org }) {
  const audit = useQuery({ queryKey: ['orgs', org.id, 'audit'], queryFn: () => authGateway.audit(org.id) });
  return (
    <Panel className="flex flex-col gap-3 p-6">
      <SectionTitle eyebrow={org.name} title="Audit log" intro="Sign-ins, membership changes and project changes in this organization." />
      <div className="max-h-80 overflow-y-auto">
        <table className="w-full text-[12.5px]" style={{ borderCollapse: 'collapse' }}>
          <tbody>
            {(audit.data ?? []).map((e, i) => (
              <tr key={i} style={{ borderTop: i ? '1px solid var(--border-subtle)' : 'none', color: 'var(--text-body)' }}>
                <td className="os-font-mono whitespace-nowrap py-1.5 pr-3 text-[11.5px]" style={{ color: 'var(--text-muted)' }}>
                  {new Date(e.at).toLocaleString()}
                </td>
                <td className="py-1.5 pr-3">{e.userEmail || '—'}</td>
                <td className="os-font-mono py-1.5 pr-3 text-[11.5px]">{e.action}</td>
                <td className="py-1.5">{e.target}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
