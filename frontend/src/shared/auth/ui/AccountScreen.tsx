import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { CopyBlock } from '@/shared/design-system/CopyBlock';
import { Field as LabelledField } from '@/shared/design-system/Field';
import { IconButton } from '@/shared/design-system/IconButton';
import { Loading, Notice } from '@/shared/design-system/Notice';
import { Panel } from '@/shared/design-system/Panel';
import { PanelHeader } from '@/shared/design-system/PanelHeader';
import { RunButton } from '@/shared/design-system/RunButton';
import { authGateway } from '../httpAuthGateway';
import { AUTH_STATUS_KEY, useIsDemo, useLinkedIdentities, useSession, useSsoProviders } from '../useAuth';
import { apiErrorMessage, passwordProblem, roleLabel } from '../rules';
import { Field, FormError } from './AuthFrame';
import { formatDate, inputClass } from './formStyles';
import { mcpSetup } from '../mcp';

const TOKENS_KEY = ['auth', 'tokens'] as const;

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
        <Panel className="flex flex-col gap-4 p-5">
          <PanelHeader title={user.name} intro={`${user.email}. Demo accounts are shared, so their name and password can’t be changed.`} />
        </Panel>
      ) : (
        <ProfilePanel name={user.name} email={user.email} />
      )}
      <Panel className="flex flex-col gap-3 p-5">
        <PanelHeader title="Your organizations" />
        <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-1.5">
          {orgs.map((o) => (
            <div key={o.id} className="contents">
              <dt>{o.name}</dt>
              <dd className="m-0" style={{ color: 'var(--text-muted)' }}>
                {roleLabel(o.role)}
              </dd>
            </div>
          ))}
        </dl>
        {user.isInstanceAdmin && (
          <p className="m-0" style={{ color: 'var(--text-muted)' }}>
            You also administer this install (infrastructure, notebooks).
          </p>
        )}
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
    <Panel className="flex flex-col gap-4 p-5">
      <PanelHeader title="Profile" />
      <form
        className="flex max-w-md flex-col gap-4"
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
          {save.isSuccess && name.trim() === initial && <Notice tone="success">Saved.</Notice>}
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
    <Panel className="flex flex-col gap-4 p-5">
      <PanelHeader
        title="Sign-in methods"
        intro="Signing in with GitHub or Google links that account to this one when its verified email matches yours."
      />
      {linked.length === 0 ? (
        <p className="m-0" style={{ color: 'var(--text-muted)' }}>
          None linked yet. Sign out and use “Sign in with {providers.map((p) => p.label).join('” or “')}” to link one.
        </p>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
          {linked.map((i) => (
            <li key={i.provider + i.email} style={{ color: 'var(--text-body)' }}>
              <span className="font-semibold">{label(i.provider)}</span> {i.email}
              <span style={{ color: 'var(--text-muted)' }}>, last used {formatDate(i.lastUsedAt)}</span>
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
    <Panel className="flex flex-col gap-4 p-5">
      <PanelHeader title="Change password" intro="Other browsers you’re signed in on are signed out." />
      <form className="flex max-w-md flex-col gap-4" onSubmit={onSubmit}>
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
          {change.isSuccess && <Notice tone="success">Password changed.</Notice>}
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
    <Panel className="flex flex-col gap-4 p-5">
      <PanelHeader
        title="API tokens"
        intro="A token acts as you, with your roles, from scripts and tools: send it as “Authorization: Bearer <token>”."
      />
      {shown && <CopyBlock label="Your new token. Copy it now; it won’t be shown again." text={shown} copyLabel="Copy token" />}
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) create.mutate();
        }}
      >
        <LabelledField label="Name" className="flex-1 basis-48">
          <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} placeholder="nightly export" maxLength={60} />
        </LabelledField>
        <LabelledField label="Expires">
          <select className={inputClass} value={days} onChange={(e) => setDays(Number(e.target.value))}>
            <option value={30}>in 30 days</option>
            <option value={90}>in 90 days</option>
            <option value={365}>in a year</option>
            <option value={0}>never</option>
          </select>
        </LabelledField>
        <RunButton type="submit" disabled={create.isPending || !name.trim()}>
          Create token
        </RunButton>
      </form>
      <FormError message={create.isError ? apiErrorMessage(create.error) : revoke.isError ? apiErrorMessage(revoke.error) : ''} />
      {tokens.isLoading && <Loading>Loading your tokens</Loading>}
      {tokens.isError && <Notice>Couldn’t load your tokens. {apiErrorMessage(tokens.error)}</Notice>}
      {tokens.data?.length === 0 && (
        <p className="m-0" style={{ color: 'var(--text-muted)' }}>
          No tokens yet.
        </p>
      )}
      {(tokens.data?.length ?? 0) > 0 && (
        <div className="os-table-frame">
          <table className="os-table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Token</th>
                <th>Last used</th>
                <th>Expires</th>
                <th>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {tokens.data!.map((t) => (
                <tr key={t.id}>
                  <td>{t.name}</td>
                  <td className="os-font-mono text-[12px]">{t.displayPrefix}…</td>
                  <td>{t.lastUsedAt ? formatDate(t.lastUsedAt) : 'never'}</td>
                  <td>{t.expiresAt ? formatDate(t.expiresAt) : 'never'}</td>
                  <td>
                    <IconButton
                      label={`Revoke ${t.name}`}
                      className="ml-auto"
                      disabled={revoke.isPending}
                      onClick={() => {
                        if (window.confirm(`Revoke the token “${t.name}”? Anything using it stops working.`)) revoke.mutate(t.id);
                      }}
                    >
                      <Trash2 size={16} strokeWidth={1.75} />
                    </IconButton>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

function AssistantPanel({ token }: { token: string }) {
  const setup = mcpSetup(window.location.origin, token);
  return (
    <Panel className="flex flex-col gap-4 p-5">
      <PanelHeader
        title="Connect an AI assistant"
        intro="Claude and other MCP clients can read your projects through OpenScale’s MCP server, as you: only what your roles allow, never a change. Create a token above, then add the server."
      />
      <CopyBlock label="Server URL" text={setup.url} copyLabel="Copy the server URL" />
      <CopyBlock label="Claude Code" text={setup.claudeCode} copyLabel="Copy the Claude Code command" />
      <CopyBlock label="Other clients (mcpServers JSON)" text={setup.json} copyLabel="Copy the JSON" />
      <Notice tone="info">
        What a connected client reads leaves OpenScale: it goes to whichever AI service that client uses. Project admins can keep a
        project out of reach from its Home screen. Revoking the token cuts the client off.
      </Notice>
    </Panel>
  );
}
