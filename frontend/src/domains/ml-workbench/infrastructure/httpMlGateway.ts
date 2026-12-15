import { apiGet } from '@/shared/api/httpClient';
import { projectApiPath } from '@/shared/project/rules';
import type { MlGateway } from '../application/MlGateway';
import type { MlRun } from '../domain/entities';

export const httpMlGateway: MlGateway = {
  listRuns: (slug) => apiGet<MlRun[]>(projectApiPath(slug, 'ml/runs')),
};
