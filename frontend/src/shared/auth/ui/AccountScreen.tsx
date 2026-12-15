import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Trash2 } from 'lucide-react';
import { Panel } from '@/shared/design-system/Panel';
import { RunButton } from '@/shared/design-system/RunButton';
import { authGateway } from '../httpAuthGateway';
import { AUTH_STATUS_KEY, useIsDemo, useLinkedIdentities, useSession, useSsoProviders } from '../useAuth';
import { apiErrorMessage, passwordProblem, roleLabel } from '../rules';
import { Field, FormError } from './AuthFrame';
import { formatDate, inputClass, inputStyle } from './formStyles';
import { mcpSetup } from '../mcp';

const TOKENS_KEY = ['auth', 'tokens'] as const;

export function SectionTitle({ eyebrow, title, intro }: { eyebrow: string; title: string; intro?: string }) {
  return (
    <div>
      <span className="os-font-mono text-[11px] uppercase tracking-[0.1em]" style={{ color: 'var(--text-subtle)' }}>
        {eyebrow}
      </span>
      <h2 className="m-0 mt-1 text-base" style={{ color: 'var(--text-heading)' }}>
        {title}
      </h2>
      {intro && (
        <p className="m-0 mt-1 text-sm" style={{ color: 'var(--text-muted)' }}>
          {intro}
        </p>
      )}
    </div>
  );
}

/** /account -- the signed-in user's profile, password, API tokens and how
 * to connect an AI assistant. */
export function AccountScreen() {
  const { user, orgs } = useSession();
  const demo = useIsDemo();
  // A token just created: shown once, and filled into the assistant setup.
  const [newToken, setNewToken] = useState('');
  return (
    <div className="flex max-w-3xl flex-col gap-5">
      {demo ? (
        <Panel className="flex flex-col gap-1 p-6">
          <SectionTitle eyebrow="Demo account" title={user.name} intro={`${user.email}. Demo accounts are shared, so their name and password can’t be changed.`} />
        </Panel>
      ) : (
        <ProfilePanel name={user.name} email={user.email} />
      )}
      <Panel className="flex flex-col gap-2 p-6">
        <SectionTitle eyebrow="Access" title="Your organizations" />
        <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm">
          {orgs.map((o) => (
            <li key={o.id} style={{ color: 'var(--text-body)' }}>
              {o.name} <span style={{ color: 'var(--text-muted)' }}>— {roleLabel(o.role)}</span>
            </li>
          ))}
          {user.isInstanceAdmin && <li style={{ color: 'var(--text-muted)' }}>You also administer this install (infrastructure, notebooks).</li>}
        </ul>
      </Panel>
      {!demo && <SignInMethodsPanel />}
      {!demo && <PasswordPanel />}
      <TokensPanel shown={newToken} onCreated={setNewToken} />
      <AssistantPanel token={newToken} />
    </div>
  );
}

function ProfilePanel({ name: initial, email }: { name: string; email: string }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(initial);
  const save = useMutation({
    mutationFn: (n: string) => authGateway.updateMe(n),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: AUTH_STATUS_KEY }),
  });
  return (
    <Panel className="flex flex-col gap-3 p-6">
      <SectionTitle eyebrow="Account" title="Profile" />
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) save.mutate(name.trim());
        }}
      >
        <Field label="Email" value={email} disabled readOnly />
        <Field label="Name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required />
        <FormError message={save.isError ? apiErrorMessage(save.error) : ''} />
        <div className="flex items-center gap-3">
          <RunButton type="submit" disabled={save.isPending || name.trim() === initial}>
            Save
          </RunButton>
          {save.isSuccess && <span className="text-[12px]" style={{ color: 'var(--text-muted)' }}>Saved.</span>}
        </div>
      </form>
    </Panel>
  );
}

/** Which outside accounts (GitHub, Google) sign this person in. Shown only
 * where the install has a provider set up or the person has used one. */
function SignInMethodsPanel() {
  const providers = useSsoProviders().data ?? [];
  const linked = useLinkedIdentities().data ?? [];
  if (providers.length === 0 && linked.length === 0) return null;
  const label = (name: string) => providers.find((p) => p.name === name)?.label ?? name;
  return (
    <Panel className="flex flex-col gap-3 p-6">
      <SectionTitle
        eyebrow="Security"
        title="Sign-in methods"
        intro="Signing in with GitHub or Google links that account to this one when its verified email matches yours."
      />
      {linked.length === 0 ? (
        <span className="text-[13px]" style={{ color: 'var(--text-muted)' }}>
          None linked yet. Sign out and use “Sign in with {providers.map((p) => p.label).join('” or “')}” to link one.
        </span>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-[13px]">
          {linked.map((i) => (
            <li key={i.provider + i.email} style={{ color: 'var(--text-body)' }}>
              <span className="font-semibold">{label(i.provider)}</span> · {i.email}{' '}
              <span style={{ color: 'var(--text-muted)' }}>— last used {formatDate(i.lastUsedAt)}</span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function PasswordPanel() {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [touched, setTouched] = useState(false);
  const change = useMutation({
    mutationFn: () => authGateway.changePassword(current, next),
    onSuccess: () => {
      setCurrent('');
      setNext('');
      setTouched(false);
    },
  });
  const problem = passwordProblem(next);
  function onSubmit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (!problem) change.mutate();
  }
  return (
    <Panel className="flex flex-col gap-3 p-6">
      <SectionTitle eyebrow="Security" title="Change password" intro="Other browsers you’re signed in on are signed out." />
      <form className="flex flex-col gap-3" onSubmit={onSubmit}>
        <Field label="Current password" type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" required />
        <Field
          label="New password"
          type="password"
          value={next}
          onChange={(e) => setNext(e.target.value)}
          autoComplete="new-password"
          error={touched && problem ? problem : ''}
          required
        />
        <FormError message={change.isError ? apiErrorMessage(change.error) : ''} />
        <div className="flex items-center gap-3">
          <RunButton type="submit" disabled={change.isPending}>
            Change password
          </RunButton>
          {change.isSuccess && <span className="text-[12px]" style={{ color: 'var(--text-muted)' }}>Password changed.</span>}
        </div>
      </form>
    </Panel>
  );
}

function TokensPanel({ shown, onCreated }: { shown: string; onCreated: (token: string) => void }) {
  const queryClient = useQueryClient();
  const tokens = useQuery({ queryKey: TOKENS_KEY, queryFn: authGateway.listTokens });
  const [name, setName] = useState('');
  const [days, setDays] = useState(90);
  const refresh = () => queryClient.invalidateQueries({ queryKey: TOKENS_KEY });
  const create = useMutation({
    mutationFn: () => authGateway.createToken(name.trim(), days),
    onSuccess: (t) => {
      onCreated(t.token);
      setName('');
      void refresh();
    },
  });
  const revoke = useMutation({ mutationFn: authGateway.revokeToken, onSuccess: refresh });

  return (
    <Panel className="flex flex-col gap-3 p-6">
      <SectionTitle
        eyebrow="Automation"
        title="API tokens"
        intro="A token acts as you, with your roles, from scripts and tools: send it as “Authorization: Bearer <token>”."
      />
      {shown && (
        <div className="os-well flex flex-col gap-2 rounded-lg p-3">
          <span className="text-[12.5px]" style={{ color: 'var(--text-muted)' }}>
            Copy the token now; it won’t be shown again.
          </span>
          <div className="flex items-center gap-2">
            <code className="os-font-mono min-w-0 flex-1 break-all text-[12px]" style={{ color: 'var(--text-heading)' }}>
              {shown}
            </code>
            <button type="button" className="os-icon-btn" aria-label="Copy token" onClick={() => void navigator.clipboard?.writeText(shown)}>
              <Copy size={14} />
            </button>
          </div>
        </div>
      )}
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) create.mutate();
        }}
      >
        <label className="flex min-w-[180px] flex-1 flex-col gap-1">
          <span className="os-font-mono text-[10.5px] uppercase tracking-[0.06em]" style={{ color: 'var(--text-subtle)' }}>
            Name
          </span>
          <input className={inputClass} style={inputStyle} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. nightly export" maxLength={60} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="os-font-mono text-[10.5px] uppercase tracking-[0.06em]" style={{ color: 'var(--text-subtle)' }}>
            Expires
          </span>
          <select className={inputClass} style={inputStyle} value={days} onChange={(e) => setDays(Number(e.target.value))}>
            <option value={30}>in 30 days</option>
            <option value={90}>in 90 days</option>
            <option value={365}>in a year</option>
            <option value={0}>never</option>
          </select>
        </label>
        <RunButton type="submit" disabled={create.isPending || !name.trim()}>
          Create token
        </RunButton>
      </form>
      <FormError message={create.isError ? apiErrorMessage(create.error) : revoke.isError ? apiErrorMessage(revoke.error) : ''} />
      <table className="w-full text-[13px]" style={{ borderCollapse: 'collapse' }}>
        <thead>
          <tr className="os-font-mono text-left text-[10.5px] uppercase tracking-[0.06em]" style={{ color: 'var(--text-subtle)' }}>
            <th className="py-1.5 font-medium">Name</th>
            <th className="py-1.5 font-medium">Token</th>
            <th className="py-1.5 font-medium">Last used</th>
            <th className="py-1.5 font-medium">Expires</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {(tokens.data ?? []).map((t) => (
            <tr key={t.id} style={{ borderTop: '1px solid var(--border-subtle)', color: 'var(--text-body)' }}>
              <td className="py-2">{t.name}</td>
              <td className="os-font-mono py-2 text-[12px]">{t.displayPrefix}…</td>
              <td className="py-2">{formatDate(t.lastUsedAt)}</td>
              <td className="py-2">{t.expiresAt ? formatDate(t.expiresAt) : 'never'}</td>
              <td className="py-2 text-right">
                <button
                  type="button"
                  className="os-icon-btn"
                  aria-label={`Revoke ${t.name}`}
                  title="Revoke"
                  disabled={revoke.isPending}
                  onClick={() => {
                    if (window.confirm(`Revoke the token “${t.name}”? Anything using it stops working.`)) revoke.mutate(t.id);
                  }}
                >
                  <Trash2 size={14} />
                </button>
              </td>
            </tr>
          ))}
          {tokens.data?.length === 0 && (
            <tr>
              <td colSpan={5} className="py-3 text-[13px]" style={{ color: 'var(--text-muted)' }}>
                No tokens yet.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </Panel>
  );
}

function AssistantPanel({ token }: { token: string }) {
  const setup = mcpSetup(window.location.origin, token);
  return (
    <Panel className="flex flex-col gap-3 p-6">
      <SectionTitle
        eyebrow="AI"
        title="Connect an AI assistant"
        intro="Claude and other MCP clients can read your projects through OpenScale’s MCP server, as you: only what your roles allow, never a change. Create a token above, then add the server."
      />
      <CopyBlock label="Server URL" text={setup.url} />
      <CopyBlock label="Claude Code" text={setup.claudeCode} />
      <CopyBlock label="Other clients (mcpServers JSON)" text={setup.json} />
      <span className="text-[12.5px]" style={{ color: 'var(--text-muted)' }}>
        Project admins can keep a project out of reach from its Home screen. Revoking the token cuts the assistant off.
      </span>
    </Panel>
  );
}

function CopyBlock({ label, text }: { label: string; text: string }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="os-font-mono text-[10.5px] uppercase tracking-[0.06em]" style={{ color: 'var(--text-subtle)' }}>
        {label}
      </span>
      <div className="os-well flex items-start gap-2 rounded-lg p-3">
        <pre className="os-font-mono m-0 min-w-0 flex-1 whitespace-pre-wrap break-all text-[12px]" style={{ color: 'var(--text-heading)' }}>
          {text}
        </pre>
        <button type="button" className="os-icon-btn" aria-label={`Copy ${label}`} onClick={() => void navigator.clipboard?.writeText(text)}>
          <Copy size={14} />
        </button>
      </div>
    </div>
  );
}
