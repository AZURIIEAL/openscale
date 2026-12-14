export type SuggestionKind = 'saved_query' | 'dataset_rules' | 'pipeline';
export type SuggestionStatus = 'pending' | 'applied' | 'dismissed';

export interface SuggestionPerson {
  id: string;
  name: string;
  email: string;
}

/** A change someone (usually an AI assistant acting as them) proposed; a
 * person with the right role applies or dismisses it. `change` is the body
 * of the API request that applying it sends. */
export interface Suggestion {
  id: string;
  projectId: string;
  kind: SuggestionKind;
  target: string;
  title: string;
  rationale: string;
  change: Record<string, unknown>;
  status: SuggestionStatus;
  proposedBy: SuggestionPerson;
  decidedBy?: SuggestionPerson;
  decidedAt?: string;
  lastError?: string;
  createdAt: string;
}
