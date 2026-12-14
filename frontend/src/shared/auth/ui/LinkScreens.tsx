import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { RunButton } from '@/shared/design-system/RunButton';
import { Spinner } from '@/shared/design-system/Spinner';
import { authGateway } from '../httpAuthGateway';
import { useAcceptInvitation, useAuthStatus, useLogout } from '../useAuth';
import { apiErrorMessage, passwordProblem, roleLabel } from '../rules';
import { AuthFrame, Field, FormError } from './AuthFrame';
import { LoginScreen } from './SignInScreens';

/** /invite/:token -- joining an organization from an invitation link. New
 * addresses choose a name and password; existing accounts sign in first. */
export function AcceptInviteScreen() {
  const { token = '' } = useParams<{ token: string }>();
  const navigate = useNavigate();
  const status = useAuthStatus();
  const info = useQuery({ queryKey: ['invitation', token], queryFn: () => authGateway.getInvitation(token), retry: false });
  const accept = useAcceptInvitation(token);
  const logout = useLogout();
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [touched, setTouched] = useState(false);

  if (info.isLoading || status.isLoading) {
    return (
      <AuthFrame eyebrow="Invitation" title="Opening invitation…">
        <Spinner />
      </AuthFrame>
    );
  }
  if (info.isError || !info.data) {
    return (
      <AuthFrame eyebrow="Invitation" title="This link doesn’t work" intro={apiErrorMessage(info.error)}>
        <Link to="/">Go to OpenScale</Link>
      </AuthFrame>
    );
  }

  const inv = info.data;
  const user = status.data?.user;
  const done = () => navigate('/', { replace: true });
  const intro = (
    <>
      You’re invited to <strong>{inv.orgName}</strong> as {roleLabel(inv.role)} ({inv.email}).
    </>
  );

  if (user) {
    const sameAccount = user.email.toLowerCase() === inv.email.toLowerCase();
    return (
      <AuthFrame eyebrow="Invitation" title={`Join ${inv.orgName}`} intro={intro}>
        {sameAccount ? (
          <RunButton disabled={accept.isPending} onClick={() => accept.mutate(undefined, { onSuccess: done })}>
            {accept.isPending ? 'Joining…' : `Join ${inv.orgName}`}
          </RunButton>
        ) : (
          <>
            <p className="m-0 text-sm" style={{ color: 'var(--text-muted)' }}>
              You’re signed in as {user.email}. Sign out, then open this link again.
            </p>
            <RunButton onClick={() => logout.mutate()}>Sign out</RunButton>
          </>
        )}
        <FormError message={accept.isError ? apiErrorMessage(accept.error) : ''} />
      </AuthFrame>
    );
  }

  if (inv.accountExists) {
    // Signing in lands back here (the URL is unchanged) with a session.
    return <LoginScreen />;
  }

  const pwProblem = passwordProblem(password);
  function onSubmit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (pwProblem || !name.trim()) return;
    accept.mutate({ name: name.trim(), password }, { onSuccess: done });
  }

  return (
    <AuthFrame eyebrow="Invitation" title={`Join ${inv.orgName}`} intro={intro}>
      <form className="flex flex-col gap-3" onSubmit={onSubmit}>
        <Field label="Email" value={inv.email} disabled readOnly />
        <Field label="Your name" value={name} onChange={(e) => setName(e.target.value)} required maxLength={80} autoFocus autoComplete="name" />
        <Field
          label="Choose a password"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="new-password"
          hint="At least 10 characters."
          error={touched && pwProblem ? pwProblem : ''}
          required
        />
        <FormError message={accept.isError ? apiErrorMessage(accept.error) : ''} />
        <RunButton type="submit" disabled={accept.isPending}>
          {accept.isPending ? 'Joining…' : 'Create account and join'}
        </RunButton>
      </form>
    </AuthFrame>
  );
}

/** /reset-password/:token -- choosing a new password from an admin's link. */
export function ResetPasswordScreen() {
  const { token = '' } = useParams<{ token: string }>();
  const [password, setPassword] = useState('');
  const [touched, setTouched] = useState(false);
  const reset = useMutation({ mutationFn: (pw: string) => authGateway.completePasswordReset(token, pw) });
  const pwProblem = passwordProblem(password);

  if (reset.isSuccess) {
    return (
      <AuthFrame eyebrow="Password reset" title="Password changed" intro="You’ve been signed out everywhere. Sign in with your new password.">
        <Link to="/">Sign in</Link>
      </AuthFrame>
    );
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (!pwProblem) reset.mutate(password);
  }

  return (
    <AuthFrame eyebrow="Password reset" title="Choose a new password">
      <form className="flex flex-col gap-3" onSubmit={onSubmit}>
        <Field
          label="New password"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="new-password"
          autoFocus
          hint="At least 10 characters."
          error={touched && pwProblem ? pwProblem : ''}
          required
        />
        <FormError message={reset.isError ? apiErrorMessage(reset.error) : ''} />
        <RunButton type="submit" disabled={reset.isPending}>
          {reset.isPending ? 'Saving…' : 'Set password'}
        </RunButton>
      </form>
    </AuthFrame>
  );
}
