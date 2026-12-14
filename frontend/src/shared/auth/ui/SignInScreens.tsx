import { useState, type FormEvent } from 'react';
import { RunButton } from '@/shared/design-system/RunButton';
import { useLogin, useSetup } from '../useAuth';
import { apiErrorMessage, passwordProblem } from '../rules';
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
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    login.mutate({ email: email.trim(), password });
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
    </AuthFrame>
  );
}
