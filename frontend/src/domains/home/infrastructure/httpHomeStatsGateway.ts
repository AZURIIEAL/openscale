import { apiGet } from '@/shared/api/httpClient';
import { projectApiPath } from '@/shared/project/rules';
import type { ProjectHomeStats } from '../domain/entities';
import type { HomeJob } from '../domain/jobs';

export function fetchHomeJobs(projectSlug: string): Promise<HomeJob[]> {
  return apiGet<HomeJob[]>(projectApiPath(projectSlug, 'home/jobs'));
}

export function fetchHomeStats(projectSlug: string): Promise<ProjectHomeStats> {
  return apiGet<ProjectHomeStats>(projectApiPath(projectSlug, 'home/stats'));
}
