import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { runsQueryKey } from '@/domains/pipelines/application/useJobRuns';
import type { JobRun } from '@/domains/pipelines/domain/entities';
import { httpJobsGateway } from '@/domains/pipelines/infrastructure/httpJobsGateway';
import { useCurrentProject } from '@/shared/project/useCurrentProject';
import { currentStream } from '../domain/rules';

/** Far enough back to find a stream that has run for a while. */
const LOOK_BACK = 100;

const PAUSED_KEY = 'openscale-paused-stream';

function pausedStream(): string | null {
  try {
    return sessionStorage.getItem(PAUSED_KEY);
  } catch {
    return null;
  }
}

/**
 * The stream this screen controls: the one started here, else one still
 * going, so leaving the screen never leaves a stream without its Stop. The
 * control-plane doesn't say whether a stream is paused, so this browser tab
 * remembers it.
 */
export function useCurrentStream() {
  const { slug } = useCurrentProject();
  const [started, setStarted] = useState<JobRun>();
  const [pausedId, setPausedId] = useState(pausedStream);
  const runs = useQuery({
    queryKey: [...runsQueryKey(slug), 'streams'],
    queryFn: () => httpJobsGateway.fetchRuns(slug, { limit: LOOK_BACK, offset: 0 }),
    refetchInterval: 10_000,
  });
  const stream = started ?? currentStream(runs.data?.runs ?? []);

  function setPaused(paused: boolean) {
    const id = paused ? (stream?.id ?? null) : null;
    setPausedId(id);
    try {
      if (id) sessionStorage.setItem(PAUSED_KEY, id);
      else sessionStorage.removeItem(PAUSED_KEY);
    } catch {
      // Storage unavailable: remembered while the screen is open.
    }
  }

  return { stream, paused: stream !== undefined && stream.id === pausedId, setPaused, start: setStarted };
}
