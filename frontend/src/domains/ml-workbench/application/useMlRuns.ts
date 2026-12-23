import { useQuery } from '@tanstack/react-query';
import { inProgress } from '../domain/rules';
import { httpMlGateway } from '../infrastructure/httpMlGateway';

const gateway = httpMlGateway;

export const mlRunsKey = (projectSlug: string) => ['ml-runs', projectSlug] as const;

/** The project's training runs, newest first. Polled while one is in
 * progress so it lands without a reload. */
export function useMlRuns(projectSlug: string, training: boolean) {
  return useQuery({
    queryKey: mlRunsKey(projectSlug),
    queryFn: () => gateway.listRuns(projectSlug),
    // `training` covers a run started here that MLflow doesn't list yet.
    refetchInterval: (query) => (training || query.state.data?.some(inProgress) ? 3_000 : 30_000),
  });
}
