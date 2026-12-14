import { useMutation } from '@tanstack/react-query';
import { httpQueryGateway } from '../infrastructure/httpQueryGateway';
import { useQueryTarget } from './useQueryTarget';

/** The one place a gateway implementation gets selected. */
const gateway = httpQueryGateway;

export function useRunQuery() {
  const target = useQueryTarget();
  return useMutation({
    mutationFn: (sql: string) => gateway.runQuery(target, sql),
  });
}
