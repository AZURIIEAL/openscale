import { describe, expect, it } from 'vitest';
import type { JobRun } from '@/domains/pipelines/domain/entities';
import type { Suggestion } from '@/domains/suggestions/domain/entities';
import { hasUnseen, toNotifications } from './rules';

const NOW = new Date('2026-12-23T08:00:00Z');
const run = (over: Partial<JobRun>): JobRun => ({
  id: 'r1',
  projectId: 'p1',
  jobType: 'ingest',
  params: {},
  state: 'failed',
  submittedAt: '2026-12-23T05:40:00Z',
  finishedAt: '2026-12-23T05:41:00Z',
  error: 'Column "iso_code" was not found.\nTraceback...',
  ...over,
});
const suggestion = (over: Partial<Suggestion>): Suggestion => ({
  id: 's1',
  projectId: 'p1',
  kind: 'saved_query',
  target: 'top_emitters',
  title: 'Save a top emitters query',
  rationale: '',
  change: {},
  status: 'pending',
  proposedBy: { id: 'u1', name: 'Avery', email: 'a@example.com' },
  createdAt: '2026-12-23T06:00:00Z',
  ...over,
});
const label = (type: string) => (type === 'ingest' ? 'Ingest dataset' : type);

describe('toNotifications', () => {
  it('lists failed runs and pending suggestions, newest first, each leading to its screen', () => {
    expect(toNotifications('demo', [run({})], [suggestion({})], label, NOW)).toEqual([
      { id: 'suggestion:s1', kind: 'suggestion', title: 'Save a top emitters query', detail: 'Suggested by Avery', at: '2026-12-23T06:00:00Z', path: '/p/demo/suggestions' },
      {
        id: 'run:r1',
        kind: 'failure',
        title: 'Ingest dataset failed',
        detail: 'Column "iso_code" was not found.',
        at: '2026-12-23T05:41:00Z',
        path: '/p/demo/pipelines',
        navState: { selectedRunId: 'r1' },
      },
    ]);
  });

  it('ignores runs that did not fail, failures older than a day and decided suggestions', () => {
    const runs = [run({ state: 'succeeded' }), run({ state: 'cancelled' }), run({ finishedAt: '2026-12-22T07:59:00Z' })];
    expect(toNotifications('demo', runs, [suggestion({ status: 'applied' })], label, NOW)).toEqual([]);
  });

  it('says so when a failure gave no reason', () => {
    expect(toNotifications('demo', [run({ error: undefined })], [], label, NOW)[0].detail).toBe('No reason was reported. Open the log.');
  });
});

describe('hasUnseen', () => {
  const items = toNotifications('demo', [run({})], [], label, NOW);
  it('is true until the menu was opened after the newest one', () => {
    expect(hasUnseen(items, undefined)).toBe(true);
    expect(hasUnseen(items, '2026-12-23T05:00:00Z')).toBe(true);
    expect(hasUnseen(items, '2026-12-23T05:41:00Z')).toBe(false);
    expect(hasUnseen([], undefined)).toBe(false);
  });
});
