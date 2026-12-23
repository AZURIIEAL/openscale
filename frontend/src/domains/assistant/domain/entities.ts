/** A company whose model can answer, set up by whoever runs the install. */
export interface AssistantProvider {
  id: string;
  name: string;
  model: string;
}

export interface AssistantStatus {
  enabled: boolean;
  /** Empty while the assistant is off; the first is the default. */
  providers: AssistantProvider[];
}

/** One tool the assistant used while answering. */
export interface AssistantStep {
  tool: string;
  input: Record<string, unknown>;
  error: boolean;
  /** The suggestion it filed, when it proposed a change. */
  suggestionId?: string;
}

/** A line of the conversation as the screen keeps it. */
export interface ChatEntry {
  role: 'user' | 'assistant';
  text: string;
  steps?: AssistantStep[];
  /** Requests the person can send next with one click. */
  next?: string[];
}

export interface AssistantReply {
  reply: string;
  steps: AssistantStep[];
  next: string[];
}

/** A provider as the Settings screen shows it, never with its key. */
export interface ProviderSetting {
  id: string;
  name: string;
  model: string;
  /** Saved in Settings, set on the server, or none. */
  key: 'saved' | 'server' | '';
  /** The end of a saved key. */
  ending?: string;
}

export interface AssistantSettings {
  /** The default provider; empty while none has a key. */
  provider: string;
  providers: ProviderSetting[];
}
