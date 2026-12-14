/** Mirrors control-plane/internal/projects.Project's JSON shape. */
export interface Project {
  id: string;
  slug: string;
  name: string;
  description: string;
  /** Feature flags, e.g. { beta_ml: true }; jobs may require one. */
  features: Record<string, boolean>;
  aiSettings: Record<string, unknown>;
  createdAt: string;
  archivedAt?: string;
}

export interface CreateProjectInput {
  name: string;
  /** Optional; the control-plane derives one from the name when omitted. */
  slug?: string;
  description?: string;
}
