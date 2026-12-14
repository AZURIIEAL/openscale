import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { httpSuggestionsGateway } from '../infrastructure/httpSuggestionsGateway';

const gateway = httpSuggestionsGateway;

export const suggestionsKey = (projectSlug: string) => ['suggestions', projectSlug] as const;

/** All of the project's suggestions, newest first; refreshed now and then
 * so an assistant's proposals show up without a reload. */
export function useSuggestions(projectSlug: string) {
  return useQuery({
    queryKey: suggestionsKey(projectSlug),
    queryFn: () => gateway.list(projectSlug),
    refetchInterval: 15_000,
  });
}

/** Apply or dismiss; either way everything the change may touch is refetched. */
export function useDecideSuggestion(projectSlug: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'apply' | 'dismiss' }) =>
      action === 'apply' ? gateway.apply(projectSlug, id) : gateway.dismiss(projectSlug, id),
    onSettled: () => queryClient.invalidateQueries(),
  });
}
