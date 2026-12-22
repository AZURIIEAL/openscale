import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useCurrentProject } from '@/shared/project/useCurrentProject';
import { httpJobsGateway } from '@/domains/pipelines/infrastructure/httpJobsGateway';
import { useJobCatalog } from '@/domains/pipelines/application/useJobCatalog';
import { suggestionsKey } from '@/domains/suggestions/application/useSuggestions';
import { httpSuggestionsGateway } from '@/domains/suggestions/infrastructure/httpSuggestionsGateway';
import { hasUnseen, toNotifications } from '../domain/rules';

const seenKey = (slug: string) => `openscale-notifications-seen:${slug}`;

/** The current project's notifications and whether any are new. When they
 * were last looked at is kept in this browser only. */
export function useNotifications() {
  const { slug, project } = useCurrentProject();
  const enabled = project !== undefined;
  const runs = useQuery({
    queryKey: ['notifications', slug, 'runs'],
    queryFn: () => httpJobsGateway.fetchRuns(slug, { limit: 50, offset: 0 }),
    enabled,
    refetchInterval: 15_000,
  });
  const suggestions = useQuery({
    queryKey: suggestionsKey(slug),
    queryFn: () => httpSuggestionsGateway.list(slug),
    enabled,
    refetchInterval: 15_000,
  });
  const { data: catalog } = useJobCatalog();
  const [, setOpened] = useState(0);

  const items = useMemo(
    () =>
      toNotifications(
        slug,
        runs.data?.runs ?? [],
        suggestions.data ?? [],
        (type) => catalog?.find((j) => j.type === type)?.label ?? type,
        new Date(),
      ),
    [slug, runs.data, suggestions.data, catalog],
  );

  return {
    items,
    projectName: project?.name,
    failed: runs.isError || suggestions.isError,
    unseen: hasUnseen(items, localStorage.getItem(seenKey(slug)) ?? undefined),
    markSeen: () => {
      if (items.length > 0) localStorage.setItem(seenKey(slug), items[0].at);
      setOpened((n) => n + 1);
    },
  };
}
