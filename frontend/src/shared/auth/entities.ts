/** Mirrors control-plane/internal/auth's JSON shapes. */

export type Role = 'owner' | 'admin' | 'editor' | 'viewer';

/** What a role may do; the control-plane's auth.Action. */
export type Action = 'read' | 'write' | 'create_project' | 'admin_project' | 'manage_members' | 'manage_org';

export interface User {
  id: string;
  email: string;
  name: string;
  isInstanceAdmin: boolean;
  createdAt: string;
  lastLoginAt?: string;
}

export interface Org {
  id: string;
  slug: string;
  name: string;
  /** The signed-in user's role in it. */
  role: Role;
  createdAt: string;
}

export interface AuthStatus {
  /** True on a fresh install: no account exists yet. */
  setupRequired: boolean;
  user: User | null;
  orgs: Org[];
  /** Whether instance admins may start/stop containers on this install. */
  infraControls: boolean;
}

export interface Member {
  userId: string;
  email: string;
  name: string;
  role: Role;
  joinedAt: string;
  lastLoginAt?: string;
  disabled: boolean;
}

export interface Invitation {
  id: string;
  orgId: string;
  orgName: string;
  email: string;
  role: Role;
  createdAt: string;
  expiresAt: string;
}

export interface InvitationInfo extends Invitation {
  accountExists: boolean;
}

export interface ApiToken {
  id: string;
  name: string;
  displayPrefix: string;
  createdAt: string;
  lastUsedAt?: string;
  expiresAt?: string;
}

export interface AuditEntry {
  at: string;
  userEmail?: string;
  action: string;
  target: string;
  details?: Record<string, unknown>;
  ip?: string;
}

/** A link secret, shown once. */
export interface CreatedLink {
  token: string;
  expiresAt: string;
}
