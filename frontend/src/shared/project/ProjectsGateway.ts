import type { CreateProjectInput, Project, Sample } from './entities';

/** Port for the projects API; httpProjectsGateway implements it. */
export interface ProjectsGateway {
  list(): Promise<Project[]>;
  create(input: CreateProjectInput): Promise<Project>;
  update(slug: string, patch: { name?: string; description?: string; aiSettings?: Record<string, unknown> }): Promise<Project>;
  /** A project file (control-plane/internal/bundle); the server validates it. */
  importProject(orgId: string, bundle: unknown): Promise<Project>;
  listSamples(): Promise<Sample[]>;
  /** name/slug, when given, replace the sample's own. */
  createFromSample(input: { orgId: string; sample: string; name?: string; slug?: string }): Promise<Project>;
}
