import { apiGet, apiPost } from '@/shared/api/httpClient';
import { projectApiPath } from '@/shared/project/rules';
import type { SuggestionsGateway } from '../application/SuggestionsGateway';
import type { Suggestion } from '../domain/entities';

export const httpSuggestionsGateway: SuggestionsGateway = {
  list: (slug, status) => apiGet<Suggestion[]>(projectApiPath(slug, `suggestions${status ? `?status=${status}` : ''}`)),
  apply: (slug, id) => apiPost<Suggestion>(projectApiPath(slug, `suggestions/${encodeURIComponent(id)}/apply`)),
  dismiss: (slug, id) => apiPost<Suggestion>(projectApiPath(slug, `suggestions/${encodeURIComponent(id)}/dismiss`)),
};
