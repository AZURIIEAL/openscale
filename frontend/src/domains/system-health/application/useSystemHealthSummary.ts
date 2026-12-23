import { useQuery } from '@tanstack/react-query';
import { httpSystemHealthGateway } from '../infrastructure/httpSystemHealthGateway';

/**
 * The one place a gateway implementation gets selected.
 */
const gateway = httpSystemHealthGateway;

export function useSystemHealthSummary() {
  return useQuery({
    queryKey: ['system-health', 'summary'],
    queryFn: () => gateway.fetchSummary(),
    refetchInterval: 10_000,
  });
}
