import type { Suggestion, SuggestionStatus } from '../domain/entities';

/** Port: a project's proposed changes. */
export interface SuggestionsGateway {
  list(projectSlug: string, status?: SuggestionStatus): Promise<Suggestion[]>;
  /** Applies the change as the signed-in person; rejects with the project's reason. */
  apply(projectSlug: string, id: string): Promise<Suggestion>;
  dismiss(projectSlug: string, id: string): Promise<Suggestion>;
}
