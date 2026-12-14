import { apiDelete, apiGet, apiPatch, apiPost } from '@/shared/api/httpClient';
import type { ProjectsGateway } from './ProjectsGateway';
import type { Project, Sample } from './entities';

export const httpProjectsGateway: ProjectsGateway = {
  list: () => apiGet<Project[]>('/api/projects'),
  create: (input) => apiPost<Project>('/api/projects', input),
  update: (slug, patch) => apiPatch<Project>(`/api/projects/${encodeURIComponent(slug)}`, patch),
  archive: (slug) => apiDelete(`/api/projects/${encodeURIComponent(slug)}`),
  listSamples: () => apiGet<Sample[]>('/api/samples'),
  createFromSample: (input) => apiPost<Project>('/api/projects/from-sample', input),
  importProject: (orgId, bundle) => apiPost<Project>(`/api/projects/import?orgId=${encodeURIComponent(orgId)}`, bundle),
};
