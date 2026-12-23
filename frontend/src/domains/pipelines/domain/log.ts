import type { JobRun, JobState, PipelineRun } from './entities';

const inProgress = (state: JobState) => state === 'queued' || state === 'running';

/** The log to open when nobody picked one: the newest step of a running
 * pipeline, else a job running on its own, else none. */
export function firstLog(pipelineRuns: PipelineRun[], runs: JobRun[]): string | null {
  return pipelineRuns.find((r) => r.status === 'running')?.jobs.at(-1)?.runId ?? runs.find((r) => inProgress(r.state))?.id ?? null;
}

/**
 * The log to show after the pipeline runs changed from `before` to `after`.
 * It moves only along the pipeline it is already on, and only from a step
 * that finished well: another pipeline never takes over a log someone is
 * reading, and a failed step's log stays.
 */
export function nextLog(shown: string, before: PipelineRun[], after: PipelineRun[]): string {
  const holds = (r: PipelineRun) => r.jobs.some((j) => j.runId === shown);
  const was = before.find(holds);
  const is = after.find(holds);
  if (!was || !is || is.status !== 'running') return shown;
  // On an earlier step opened on purpose: nothing to follow.
  const atTip = was.jobs.at(-1)?.runId === shown || was.jobs.some((j) => j.runId === shown && inProgress(j.status));
  const now = is.jobs.find((j) => j.runId === shown)?.status;
  return atTip && (now === 'succeeded' || now === 'partial') ? (is.jobs.at(-1)?.runId ?? shown) : shown;
}

/** Why a run failed, when its log doesn't say so itself: a run whose worker
 * died, for example, never wrote it down. */
export function reasonNotInLog(error: string | undefined, lines: string[]): string | undefined {
  const reason = error?.trim();
  if (!reason) return undefined;
  const first = reason.split('\n')[0];
  return lines.some((l) => l.includes(first)) ? undefined : reason;
}
