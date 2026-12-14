import { useQuery } from '@tanstack/react-query';
import { httpQueryGateway } from '../infrastructure/httpQueryGateway';
import { useQueryTarget } from './useQueryTarget';

const gateway = httpQueryGateway;

export function useCatalog() {
  const target = useQueryTarget();
  return useQuery({
    queryKey: ['sql-editor', target.projectSlug, 'catalog'],
    queryFn: () => gateway.fetchCatalog(target),
    enabled: target.projectSlug !== '',
    // The dataset list changes when an ingest finishes, so it is also
    // invalidated by the datasets hooks.
    staleTime: 30 * 1000,
  });
}
