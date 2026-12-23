import { apiGet, apiPost } from '@/shared/api/httpClient';
import { projectApiPath } from '@/shared/project/rules';
import type { AssistantGateway } from '../application/AssistantGateway';
import type { AssistantReply, AssistantStatus } from '../domain/entities';

export const httpAssistantGateway: AssistantGateway = {
  status: () => apiGet<AssistantStatus>('/api/assistant'),
  ask: (slug, messages, provider) => apiPost<AssistantReply>(projectApiPath(slug, 'assistant'), { provider, messages }),
};
