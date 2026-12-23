import { useEffect, useReducer } from 'react';
import { openLiveSocket } from '@/shared/api/liveSocket';
import { projectApiPath } from '@/shared/project/rules';
import { useCurrentProject } from '@/shared/project/useCurrentProject';
import type { JobRun, JobState } from '../domain/entities';
import { mapApiJobRun, type ApiJobRun } from '../infrastructure/apiMapping';

interface JobRunEventsState {
  state: JobState | null;
  logLines: string[];
  /** The run as it stood when the socket opened. */
  run?: JobRun;
  /** The socket is down: what is shown may be out of date. */
  lost: boolean;
}

type LiveEvent = { type: 'status'; status: JobState } | { type: 'log'; line: string };

type Action = { type: 'reset' } | { type: 'lost'; lost: boolean } | { type: 'backfill'; run: ApiJobRun } | { type: 'event'; event: LiveEvent };

const NOTHING: JobRunEventsState = { state: null, logLines: [], lost: false };

const isOver = (state: JobState) => state !== 'queued' && state !== 'running';

function reducer(current: JobRunEventsState, action: Action): JobRunEventsState {
  switch (action.type) {
    case 'reset':
      return NOTHING;
    case 'lost':
      return { ...current, lost: action.lost };
    case 'backfill':
      // A run's log is stored when it ends. Reconnecting before that brings
      // none, so the lines already here stay.
      return {
        ...current,
        run: mapApiJobRun(action.run),
        state: action.run.status,
        logLines: action.run.logOutput ? action.run.logOutput.split('\n') : current.logLines,
      };
    case 'event':
      return action.event.type === 'status'
        ? { ...current, state: action.event.status }
        : { ...current, logLines: [...current.logLines, action.event.line] };
  }
}

/**
 * Live status and log of one job run, over the control-plane's per-job
 * WebSocket. The first frame is the whole run (no `type`); every one after it
 * is a `{type: 'status'|'log', ...}` event, until the run ends. A socket that
 * drops before that reconnects, and `lost` says so meanwhile.
 */
export function useJobRunEvents(jobId: string | null) {
  const [state, dispatch] = useReducer(reducer, NOTHING);
  const { slug } = useCurrentProject();

  useEffect(() => {
    dispatch({ type: 'reset' });
    if (!jobId || !slug) return;
    let over = false;
    return openLiveSocket<ApiJobRun | LiveEvent>(
      projectApiPath(slug, `ws/jobs/${jobId}`),
      (data) => {
        const isEvent = 'type' in data;
        if (isEvent) dispatch({ type: 'event', event: data });
        else dispatch({ type: 'backfill', run: data });
        if ((!isEvent || data.type === 'status') && isOver(data.status)) over = true;
      },
      (status) => status !== 'connecting' && dispatch({ type: 'lost', lost: status === 'disconnected' }),
      () => over,
    );
  }, [jobId, slug]);

  return state;
}
