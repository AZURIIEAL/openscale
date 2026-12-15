import { apiGet, apiPatch, apiPost, apiSend } from '@/shared/api/httpClient';
import type {
  ApiToken,
  AuditEntry,
  AuthStatus,
  CreatedLink,
  Invitation,
  InvitationInfo,
  LinkedIdentity,
  Member,
  Org,
  Role,
  SsoProvider,
  User,
} from './entities';

const enc = encodeURIComponent;

/** Sign-in, the signed-in account, and organization administration. */
export const authGateway = {
  status: () => apiGet<AuthStatus>('/api/auth/status'),
  setup: (input: { email: string; name: string; password: string; orgName: string }) =>
    apiPost<AuthStatus>('/api/auth/setup', input),
  login: (email: string, password: string) => apiPost<AuthStatus>('/api/auth/login', { email, password }),
  signup: (input: { email: string; name: string; password: string; orgName: string }) =>
    apiPost<AuthStatus>('/api/auth/signup', input),
  logout: () => apiSend('POST', '/api/auth/logout'),
  ssoProviders: () => apiGet<SsoProvider[]>('/api/auth/sso'),
  identities: () => apiGet<LinkedIdentity[]>('/api/auth/identities'),

  updateMe: (name: string) => apiPatch<User>('/api/auth/me', { name }),
  changePassword: (currentPassword: string, newPassword: string) =>
    apiSend('POST', '/api/auth/password', { currentPassword, newPassword }),
  listTokens: () => apiGet<ApiToken[]>('/api/auth/tokens'),
  createToken: (name: string, expiresInDays: number) =>
    apiPost<ApiToken & { token: string }>('/api/auth/tokens', { name, expiresInDays }),
  revokeToken: (id: string) => apiSend('DELETE', `/api/auth/tokens/${enc(id)}`),

  getInvitation: (token: string) => apiGet<InvitationInfo>(`/api/auth/invitations/${enc(token)}`),
  acceptInvitation: (token: string, input?: { name: string; password: string }) =>
    apiPost<AuthStatus>(`/api/auth/invitations/${enc(token)}/accept`, input ?? {}),
  completePasswordReset: (token: string, password: string) =>
    apiSend('POST', `/api/auth/password-resets/${enc(token)}`, { password }),

  createOrg: (name: string) => apiPost<Org>('/api/orgs', { name }),
  listMembers: (org: string) => apiGet<Member[]>(`/api/orgs/${enc(org)}/members`),
  updateMember: (org: string, userId: string, role: Role) =>
    apiSend('PATCH', `/api/orgs/${enc(org)}/members/${enc(userId)}`, { role }),
  removeMember: (org: string, userId: string) => apiSend('DELETE', `/api/orgs/${enc(org)}/members/${enc(userId)}`),
  resetLink: (org: string, userId: string) =>
    apiPost<CreatedLink>(`/api/orgs/${enc(org)}/members/${enc(userId)}/password-reset`),
  listInvitations: (org: string) => apiGet<Invitation[]>(`/api/orgs/${enc(org)}/invitations`),
  invite: (org: string, email: string, role: Role) =>
    apiPost<Invitation & { token: string }>(`/api/orgs/${enc(org)}/invitations`, { email, role }),
  revokeInvitation: (org: string, id: string) => apiSend('DELETE', `/api/orgs/${enc(org)}/invitations/${enc(id)}`),
  audit: (org: string) => apiGet<AuditEntry[]>(`/api/orgs/${enc(org)}/audit?limit=200`),
};
