import { describe, expect, it } from 'vitest';
import { firstLog, nextLog, reasonNotInLog } from './log';
import type { JobRun, JobState, PipelineRun } from './entities';

const run = (id: string, status: PipelineRun['status'], jobs: [string, JobState][]) =>
  ({ id, status, jobs: jobs.map(([runId, s], stepIndex) => ({ runId, status: s, stepIndex })) }) as PipelineRun;
const job = (id: string, state: JobState) => ({ id, state }) as JobRun;

describe('firstLog', () => {
  it('opens on the newest step of the pipeline that is running', () => {
    expect(firstLog([run('a', 'failed', [['r1', 'failed']]), run('b', 'running', [['r2', 'succeeded'], ['r3', 'running']])], [])).toBe('r3');
  });
  it('falls back to a job running on its own, then to nothing', () => {
    expect(firstLog([], [job('r1', 'failed'), job('r2', 'queued')])).toBe('r2');
    expect(firstLog([run('a', 'failed', [['r1', 'failed']])], [job('r1', 'failed')])).toBeNull();
  });
});

describe('nextLog', () => {
  const failed = run('old', 'failed', [['bad', 'failed']]);
  it('keeps a log someone opened while another pipeline moves on', () => {
    const before = [run('b', 'running', [['r2', 'running']]), failed];
    const after = [run('b', 'running', [['r2', 'succeeded'], ['r3', 'running']]), failed];
    expect(nextLog('bad', before, after)).toBe('bad');
  });
  it('follows a pipeline from a step that finished to the one after it', () => {
    const before = [run('b', 'running', [['r2', 'running']])];
    const between = [run('b', 'running', [['r2', 'succeeded']])];
    const after = [run('b', 'running', [['r2', 'succeeded'], ['r3', 'queued']])];
    expect(nextLog('r2', before, after)).toBe('r3');
    expect(nextLog('r2', before, between)).toBe('r2');
    expect(nextLog('r2', between, after)).toBe('r3');
  });
  it('stays on a step that failed, and on an earlier step opened on purpose', () => {
    const before = [run('b', 'running', [['r2', 'running'], ['r3', 'running']])];
    expect(nextLog('r2', before, [run('b', 'running', [['r2', 'failed'], ['r3', 'running']])])).toBe('r2');
    const later = run('b', 'running', [['r1', 'succeeded'], ['r2', 'running']]);
    expect(nextLog('r1', [later], [run('b', 'running', [['r1', 'succeeded'], ['r2', 'succeeded'], ['r3', 'running']])])).toBe('r1');
  });
});

describe('reasonNotInLog', () => {
  it('gives the reason only when the log does not already say it', () => {
    expect(reasonNotInLog('The worker stopped.', [])).toBe('The worker stopped.');
    expect(reasonNotInLog('Column x was not found.\nTraceback', ['12:01 Column x was not found.'])).toBeUndefined();
    expect(reasonNotInLog(undefined, ['a'])).toBeUndefined();
  });
});
