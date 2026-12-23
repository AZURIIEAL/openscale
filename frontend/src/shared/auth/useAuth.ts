import { createContext, useContext } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { authGateway } from './httpAuthGateway';
import type { Action, AuthStatus, Org } from './entities';
import { allowed } from './rules';

export const AUTH_STATUS_KEY = ['auth', 'status'] as const;

/** Who is signed in (or whether the install still needs setting up). */
export function useAuthStatus() {
  return useQuery({
    queryKey: AUTH_STATUS_KEY,
    queryFn: () => authGateway.status(),
    staleTime: 60_000,
    retry: false,
  });
}

export type Session = AuthStatus & { user: NonNullable<AuthStatus['user']> };

/** Set by the auth gate. Screens read the session from here rather than from
 * the query, so signing out removes them before they could see no user. */
export const SessionContext = createContext<Session | null>(null);

/** The signed-in status; only valid inside the auth gate. */
export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error('useSession outside the auth gate');
  return session;
}

/** After signing in, out, or as someone else: adopt the new status (the
 * gate is observing it, so it must be updated in place, not cleared), then
 * drop everything cached for the previous identity. */
function useAdoptStatus() {
  const queryClient = useQueryClient();
  return (status: AuthStatus | null) => {
    queryClient.setQueryData<AuthStatus>(AUTH_STATUS_KEY, (prev) =>
      status ?? {
        setupRequired: false,
        infraControls: prev?.infraControls ?? false,
        signupAllowed: prev?.signupAllowed ?? false,
        user: null,
        orgs: [],
      },
    );
    queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== AUTH_STATUS_KEY[0] });
    if (!status) void queryClient.invalidateQueries({ queryKey: AUTH_STATUS_KEY });
  };
}

export function useLogin() {
  const adopt = useAdoptStatus();
  return useMutation({
    mutationFn: ({ email, password }: { email: string; password: string }) => authGateway.login(email, password),
    onSuccess: adopt,
  });
}

export function useSignup() {
  const adopt = useAdoptStatus();
  return useMutation({ mutationFn: authGateway.signup, onSuccess: adopt });
}

export function useSetup() {
  const adopt = useAdoptStatus();
  return useMutation({ mutationFn: authGateway.setup, onSuccess: adopt });
}

export function useAcceptInvitation(token: string) {
  const adopt = useAdoptStatus();
  return useMutation({
    mutationFn: (input?: { name: string; password: string }) => authGateway.acceptInvitation(token, input),
    onSuccess: adopt,
  });
}

export function useLogout() {
  const adopt = useAdoptStatus();
  return useMutation({ mutationFn: authGateway.logout, onSettled: () => adopt(null) });
}

/** True on a shared demo install, where some actions are turned off. */
export function useIsDemo(): boolean {
  return Boolean(useAuthStatus().data?.demo);
}

/** The org a screen acts in: the current project's, else the first. */
export function useOrg(orgRef?: string): Org | undefined {
  const { data } = useAuthStatus();
  const orgs = data?.orgs ?? [];
  return orgs.find((o) => o.id === orgRef || o.slug === orgRef) ?? (orgRef ? undefined : orgs[0]);
}

export function useCanInOrg(orgRef: string | undefined, action: Action): boolean {
  return allowed(useOrg(orgRef)?.role, action);
}

/** The outside sign-in providers set up on this install (none by default). */
export function useSsoProviders() {
  return useQuery({ queryKey: ['auth', 'sso'], queryFn: () => authGateway.ssoProviders(), staleTime: 5 * 60_000 });
}

/** The outside accounts the signed-in person signs in with. */
export function useLinkedIdentities() {
  return useQuery({ queryKey: ['auth', 'identities'], queryFn: () => authGateway.identities() });
}
