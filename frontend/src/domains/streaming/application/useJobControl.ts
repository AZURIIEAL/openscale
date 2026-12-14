import { useMutation } from '@tanstack/react-query';
import { apiPost } from '@/shared/api/httpClient';
import { projectApiPath } from '@/shared/project/rules';
import { useCurrentProject } from '@/shared/project/useCurrentProject';

export type JobControlAction = 'pause' | 'resume' | 'cancel' | 'setSpeed';

interface JobControlParams {
  jobId: string;
  action: JobControlAction;
  speedMultiplier?: number;
}

/**
 * Live control for an in-flight job run -- POST /api/projects/{p}/jobs/{id}/control
 * (pause/resume/speed are read by stream_dataset's send loop, see
 * worker/live_control.py). Fire-and-report-error: there's no cache this
 * affects, so no onSuccess/invalidation -- the screen tracks its own
 * optimistic state after a successful call.
 */
export function useJobControl() {
  const { slug } = useCurrentProject();
  return useMutation({
    mutationFn: ({ jobId, action, speedMultiplier }: JobControlParams) =>
      apiPost<{ ok: boolean }>(projectApiPath(slug, `jobs/${jobId}/control`), { action, speedMultiplier }),
  });
}
