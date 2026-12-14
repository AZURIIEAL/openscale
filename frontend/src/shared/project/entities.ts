import type { Role } from '@/shared/auth/entities';

/** Mirrors control-plane/internal/db.MemberProject's JSON shape: a project
 * plus its organization and the signed-in user's role there. */
export interface Project {
  id: string;
  orgId: string;
  orgSlug: string;
  orgName: string;
  role: Role;
  slug: string;
  name: string;
  description: string;
  /** Feature flags, e.g. { beta_ml: true }; jobs may require one. */
  features: Record<string, boolean>;
  aiSettings: Record<string, unknown>;
  createdAt: string;
  archivedAt?: string;
}

/** A shipped sample project (the repository's samples/). */
export interface Sample {
  key: string;
  name: string;
  description: string;
  datasets: number;
  pipelines: number;
  queries: number;
}

export interface CreateProjectInput {
  /** The organization it goes into. */
  orgId: string;
  name: string;
  /** Optional; the control-plane derives one from the name when omitted. */
  slug?: string;
  description?: string;
}
