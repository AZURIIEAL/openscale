import { apiDelete, apiGet, apiPost, apiPut } from '@/shared/api/httpClient';
import { projectApiPath } from '@/shared/project/rules';
import type { AssistantGateway } from '../application/AssistantGateway';
import type { AssistantReply, AssistantSettings, AssistantStatus } from '../domain/entities';

export const httpAssistantGateway: AssistantGateway = {
  status: () => apiGet<AssistantStatus>('/api/assistant'),
  ask: (slug, messages, provider) => apiPost<AssistantReply>(projectApiPath(slug, 'assistant'), { provider, messages }),
  settings: () => apiGet<AssistantSettings>('/api/assistant/settings'),
  save: (provider, apiKey) => apiPut<AssistantSettings>('/api/assistant/settings', { provider, apiKey }),
  revealKey: async (provider) => (await apiGet<{ apiKey: string }>(`/api/assistant/keys/${provider}`)).apiKey,
  removeKey: (provider) => apiDelete(`/api/assistant/keys/${provider}`),
};
