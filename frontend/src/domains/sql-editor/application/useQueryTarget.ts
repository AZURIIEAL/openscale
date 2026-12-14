import { useCurrentProject } from '@/shared/project/useCurrentProject';
import type { QueryTarget } from './QueryGateway';

/** The current project's query backend (see QueryTarget). */
export function useQueryTarget(): QueryTarget {
  const { slug } = useCurrentProject();
  return { projectSlug: slug };
}
