import type { AssistantReply, AssistantSettings, AssistantStatus } from '../domain/entities';

/** Port: the in-app assistant. */
export interface AssistantGateway {
  status(): Promise<AssistantStatus>;
  ask(projectSlug: string, messages: { role: 'user' | 'assistant'; text: string }[], provider: string): Promise<AssistantReply>;
  settings(): Promise<AssistantSettings>;
  /** Makes provider the default; an empty key keeps the one it has. */
  save(provider: string, apiKey: string): Promise<AssistantSettings>;
  /** A saved key, in full. */
  revealKey(provider: string): Promise<string>;
  removeKey(provider: string): Promise<void>;
}
