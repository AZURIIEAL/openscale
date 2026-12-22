import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useCurrentProject } from '@/shared/project/useCurrentProject';
import { useJobCatalog } from '@/domains/pipelines/application/useJobCatalog';
import { arrangeCards, toCards } from '../domain/jobs';
import type { HomeJob } from '../domain/jobs';
import { fetchHomeJobs } from '../infrastructure/httpHomeStatsGateway';

const isGoing = (jobs?: HomeJob[]) => jobs?.some((j) => j.runs[0]?.status === 'running' || j.runs[0]?.status === 'queued');

/** Everything that runs in the project with its latest runs, as cards in
 * the order Home shows them. Polls quickly while something is running. */
export function useHomeJobs() {
  const { slug } = useCurrentProject();
  const { data: catalog } = useJobCatalog();
  const query = useQuery({
    queryKey: ['home', slug, 'jobs'],
    queryFn: () => fetchHomeJobs(slug),
    enabled: slug !== '',
    refetchInterval: (q) => (isGoing(q.state.data) ? 2_000 : 10_000),
  });
  const cards = useMemo(
    () => query.data && arrangeCards(toCards(query.data, (type) => catalog?.find((j) => j.type === type)?.label ?? type)),
    [query.data, catalog],
  );
  return { ...query, cards, catalog };
}
