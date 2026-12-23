import { useEffect, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { onUnauthorized } from '@/shared/api/httpClient';
import { Spinner } from '@/shared/design-system/Spinner';
import { AUTH_STATUS_KEY, SessionContext, useAuthStatus, type Session } from '../useAuth';
import { LoginScreen, SetupScreen, SignupScreen } from './SignInScreens';

/**
 * Renders children only for a signed-in user. A fresh install shows
 * first-run setup; otherwise the sign-in screen. Any API call answering
 * 401 later (session expired, signed out elsewhere, password reset)
 * re-checks the status, which brings the sign-in screen back.
 */
export function AuthGate({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const status = useAuthStatus();
  const { pathname } = useLocation();

  useEffect(() => {
    onUnauthorized(() => void queryClient.invalidateQueries({ queryKey: AUTH_STATUS_KEY }));
    return () => onUnauthorized(null);
  }, [queryClient]);

  if (status.isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center gap-2 text-sm" style={{ color: 'var(--text-muted)' }}>
        <Spinner /> Loading…
      </div>
    );
  }
  if (status.isError || !status.data) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 text-sm" style={{ color: 'var(--danger)' }}>
        Could not reach the control-plane.
        <button type="button" className="underline" style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)' }} onClick={() => void status.refetch()}>
          Try again
        </button>
      </div>
    );
  }
  if (status.data.setupRequired) return <SetupScreen />;
  if (!status.data.user) {
    return pathname === '/signup' && status.data.signupAllowed ? <SignupScreen /> : <LoginScreen />;
  }
  return <SessionContext value={status.data as Session}>{children}</SessionContext>;
}
