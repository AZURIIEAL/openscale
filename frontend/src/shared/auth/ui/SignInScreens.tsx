import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { RunButton } from '@/shared/design-system/RunButton';
import { useAuthStatus, useLogin, useSetup, useSignup, useSsoProviders } from '../useAuth';
import { ROLE_HINTS, apiErrorMessage, passwordProblem, roleLabel, ssoErrorMessage, ssoStartUrl } from '../rules';
import type { DemoInfo } from '../entities';
import { AuthFrame, Field, FormError } from './AuthFrame';

/** First run: the person installing OpenScale creates the first account,
 * which owns the first organization and runs the install. */
export function SetupScreen() {
  const setup = useSetup();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [orgName, setOrgName] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [touched, setTouched] = useState(false);

  const pwProblem = passwordProblem(password);
  const mismatch = confirm !== '' && confirm !== password;

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (pwProblem || mismatch || !name.trim() || !orgName.trim()) return;
    setup.mutate({ name: name.trim(), email: email.trim(), orgName: orgName.trim(), password });
  }

  return (
    <AuthFrame
      eyebrow="Welcome"
      title="Set up this install"
      intro="Create the first account. It owns your organization and administers this OpenScale install; invite everyone else from Members afterwards."
    >
      <form className="flex flex-col gap-3" onSubmit={onSubmit}>
        <Field label="Your name" value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} autoFocus autoComplete="name" />
        <Field label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
        <Field
          label="Organization"
          hint="Your company or team; projects live inside it."
          value={orgName}
          onChange={(e) => setOrgName(e.target.value)}
          required
          maxLength={80}
          autoComplete="organization"
        />
        <Field
          label="Password"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="new-password"
          hint="At least 10 characters. A passphrase is easiest."
          error={touched && pwProblem ? pwProblem : ''}
          required
        />
        <Field
          label="Confirm password"
          type="password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          autoComplete="new-password"
          error={mismatch ? 'Passwords don’t match.' : ''}
          required
        />
        <FormError message={setup.isError ? apiErrorMessage(setup.error) : ''} />
        <RunButton type="submit" disabled={setup.isPending}>
          {setup.isPending ? 'Setting up…' : 'Create account'}
        </RunButton>
      </form>
    </AuthFrame>
  );
}

export function LoginScreen() {
  const login = useLogin();
  const status = useAuthStatus().data;
  const demo = status?.demo;
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  // A sign-in provider sends people back here with ?sso_error= when it fails.
  const [ssoError] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('sso_error');
    if (code) {
      params.delete('sso_error');
      const rest = params.toString();
      window.history.replaceState(null, '', window.location.pathname + (rest ? `?${rest}` : ''));
    }
    return ssoErrorMessage(code);
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    login.mutate({ email: email.trim(), password });
  }

  if (demo) {
    return <DemoPicker demo={demo} />;
  }

  return (
    <AuthFrame
      eyebrow="Sign in"
      title="Sign in to OpenScale"
      intro="Forgot your password? Ask an admin of your organization for a reset link."
    >
      <form className="flex flex-col gap-3" onSubmit={onSubmit}>
        <Field label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus autoComplete="username" />
        <Field label="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" />
        <FormError message={login.isError ? apiErrorMessage(login.error) : ''} />
        <RunButton type="submit" disabled={login.isPending}>
          {login.isPending ? 'Signing in…' : 'Sign in'}
        </RunButton>
      </form>
      <SsoButtons verb="Sign in" next={window.location.pathname + window.location.search} />
      <FormError message={ssoError} />
      {status?.signupAllowed && (
        <p className="mt-4 text-center text-[13px]" style={{ color: 'var(--text-muted)' }}>
          New here? <Link to="/signup">Create an account</Link>
        </p>
      )}
    </AuthFrame>
  );
}

/** The demo's sign-in: one click per role. */
function DemoPicker({ demo }: { demo: DemoInfo }) {
  const login = useLogin();
  const pending = login.isPending ? login.variables?.email : undefined;
  return (
    <AuthFrame
      eyebrow="Live demo"
      title="Try OpenScale as anyone"
      intro="Each person has a different role, so each sees different projects and can do different things. Sign out from the account menu to switch."
    >
      <div className="flex flex-col gap-2">
        {demo.accounts.map((a) => (
          <button
            key={a.email}
            type="button"
            disabled={login.isPending}
            onClick={() => login.mutate({ email: a.email, password: demo.password })}
            className="os-well flex w-full items-center justify-between gap-3 rounded-xl px-4 py-3 text-left"
            style={{ border: 'none', cursor: login.isPending ? 'default' : 'pointer', background: 'transparent' }}
          >
            <span className="min-w-0">
              <span className="block text-[14px] font-semibold" style={{ color: 'var(--text-heading)' }}>
                {a.name} <span style={{ color: 'var(--brand)' }}>· {roleLabel(a.role)}</span>
              </span>
              <span className="block truncate text-[12px]" style={{ color: 'var(--text-muted)' }}>
                {a.org} — {ROLE_HINTS[a.role]}
              </span>
            </span>
            <span className="flex-none text-[12px] font-semibold" style={{ color: 'var(--text-subtle)', whiteSpace: 'nowrap' }}>
              {pending === a.email ? 'Signing in…' : 'Sign in →'}
            </span>
          </button>
        ))}
      </div>
      <p className="m-0 text-[12px]" style={{ color: 'var(--text-subtle)' }}>
        Or sign in by hand: any address above, password <code className="os-font-mono">{demo.password}</code>.
      </p>
      <FormError message={login.isError ? apiErrorMessage(login.error) : ''} />
    </AuthFrame>
  );
}

/** "Sign in with GitHub" and the like, for each provider set up here. */
function SsoButtons({ verb, next }: { verb: string; next: string }) {
  const providers = useSsoProviders().data ?? [];
  if (providers.length === 0) return null;
  return (
    <div className="mt-4 flex flex-col gap-2">
      <span className="text-center text-[12px]" style={{ color: 'var(--text-subtle)' }}>
        or
      </span>
      {providers.map((p) => (
        <a
          key={p.name}
          href={ssoStartUrl(p.name, next)}
          className="os-well flex items-center justify-center rounded-xl px-4 py-2.5 text-[14px] font-semibold no-underline"
          style={{ color: 'var(--text-heading)' }}
        >
          {verb} with {p.label}
        </a>
      ))}
    </div>
  );
}

/** /signup, where the install allows it: an account and a new organization
 * (or the organizations that already invited this email). */
export function SignupScreen() {
  const signup = useSignup();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [orgName, setOrgName] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [touched, setTouched] = useState(false);
  const pwProblem = passwordProblem(password);
  const mismatch = confirm !== '' && confirm !== password;

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (pwProblem || mismatch || !name.trim()) return;
    signup.mutate(
      { name: name.trim(), email: email.trim(), orgName: orgName.trim(), password },
      { onSuccess: () => navigate('/', { replace: true }) },
    );
  }

  return (
    <AuthFrame
      eyebrow="Create an account"
      title="Start with OpenScale"
      intro="You get your own organization to create projects in and invite your team to. If someone already invited your email, you join them instead."
    >
      <form className="flex flex-col gap-3" onSubmit={onSubmit}>
        <Field label="Your name" value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} autoFocus autoComplete="name" />
        <Field label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
        <Field
          label="Organization"
          hint="Optional: your company or team. You can rename it later."
          value={orgName}
          onChange={(e) => setOrgName(e.target.value)}
          maxLength={80}
          autoComplete="organization"
        />
        <Field
          label="Password"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="new-password"
          hint="At least 10 characters. A passphrase is easiest."
          error={touched && pwProblem ? pwProblem : ''}
          required
        />
        <Field
          label="Confirm password"
          type="password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          autoComplete="new-password"
          error={mismatch ? 'Passwords don’t match.' : ''}
          required
        />
        <FormError message={signup.isError ? apiErrorMessage(signup.error) : ''} />
        <RunButton type="submit" disabled={signup.isPending}>
          {signup.isPending ? 'Creating your account…' : 'Create account'}
        </RunButton>
      </form>
      <SsoButtons verb="Sign up" next="/" />
      <p className="mt-4 text-center text-[13px]" style={{ color: 'var(--text-muted)' }}>
        Already have an account? <Link to="/">Sign in</Link>
      </p>
    </AuthFrame>
  );
}
