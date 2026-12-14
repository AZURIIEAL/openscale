import type { Action, Role } from './entities';

/** Highest first, as the control-plane ranks them (internal/auth). */
export const ROLES: Role[] = ['owner', 'admin', 'editor', 'viewer'];

const RANK: Record<Role, number> = { owner: 4, admin: 3, editor: 2, viewer: 1 };

const MIN_ROLE: Record<Action, Role> = {
  read: 'viewer',
  write: 'editor',
  create_project: 'editor',
  admin_project: 'admin',
  manage_members: 'admin',
  manage_org: 'owner',
};

/** Whether role may do action. The server decides; this only shapes the
 * UI so people aren't offered buttons that would answer 403. */
export function allowed(role: Role | undefined, action: Action): boolean {
  if (!role) return false;
  return RANK[role] >= RANK[MIN_ROLE[action]];
}

/** Whether actor may move a member from one role to another (or remove
 * them, with to === from). Owners manage anyone; admins manage everyone
 * below owner and may grant admin, never owner. */
export function canChangeMember(actor: Role | undefined, from: Role, to: Role): boolean {
  if (!allowed(actor, 'manage_members')) return false;
  if (actor === 'owner') return true;
  return from !== 'owner' && to !== 'owner';
}

/** The roles actor may grant, highest first. */
export function assignableRoles(actor: Role | undefined): Role[] {
  return ROLES.filter((r) => canChangeMember(actor, 'viewer', r));
}

export function roleLabel(role: Role): string {
  return role.charAt(0).toUpperCase() + role.slice(1);
}

export const ROLE_HINTS: Record<Role, string> = {
  owner: 'Everything, including the organization itself',
  admin: 'Manages members and projects',
  editor: 'Creates and changes datasets, queries, pipelines',
  viewer: 'Reads data, runs queries, sees dashboards',
};

const MIN_PASSWORD = 10;
const MAX_PASSWORD = 256;

/** Mirrors auth.ValidatePassword: '' when pw is acceptable. */
export function passwordProblem(pw: string): string {
  if ([...pw].length < MIN_PASSWORD) return `Use at least ${MIN_PASSWORD} characters.`;
  if ([...pw].length > MAX_PASSWORD) return `Use at most ${MAX_PASSWORD} characters.`;
  if (/^\d+$/.test(pw)) return 'Use more than digits.';
  return '';
}

/** The invitation link to hand an invitee; the stack has no mail server. */
export function inviteUrl(origin: string, token: string): string {
  return `${origin}/invite/${encodeURIComponent(token)}`;
}

export function resetUrl(origin: string, token: string): string {
  return `${origin}/reset-password/${encodeURIComponent(token)}`;
}

/** The server's message from an httpClient error ("POST /x failed: 401 msg"). */
export function apiErrorMessage(err: unknown): string {
  if (!(err instanceof Error)) return 'Something went wrong.';
  return err.message.replace(/^[A-Z]+ \S+ failed: \d+ /, '');
}
