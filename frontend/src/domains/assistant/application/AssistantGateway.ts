import type { AssistantReply, AssistantStatus } from '../domain/entities';

/** Port: the in-app assistant. */
export interface AssistantGateway {
  status(): Promise<AssistantStatus>;
  ask(projectSlug: string, messages: { role: 'user' | 'assistant'; text: string }[], provider: string): Promise<AssistantReply>;
}
