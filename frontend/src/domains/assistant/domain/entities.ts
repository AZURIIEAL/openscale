export interface AssistantStatus {
  enabled: boolean;
  model?: string;
}

/** One tool the assistant used while answering. */
export interface AssistantStep {
  tool: string;
  input: Record<string, unknown>;
  error: boolean;
}

/** A line of the conversation as the screen keeps it. */
export interface ChatEntry {
  role: 'user' | 'assistant';
  text: string;
  steps?: AssistantStep[];
}

export interface AssistantReply {
  reply: string;
  steps: AssistantStep[];
}
