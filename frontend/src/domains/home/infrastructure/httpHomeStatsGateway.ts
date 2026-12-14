import { apiGet } from '@/shared/api/httpClient';
import { projectApiPath } from '@/shared/project/rules';
import type { ProjectHomeStats } from '../domain/entities';

export function fetchHomeStats(projectSlug: string): Promise<ProjectHomeStats> {
  return apiGet<ProjectHomeStats>(projectApiPath(projectSlug, 'home/stats'));
}
