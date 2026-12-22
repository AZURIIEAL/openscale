import { describe, expect, it } from 'vitest';
import { activity, arrangeCards, toCards, verdict, whenLabel } from './jobs';
import type { HomeJob, HomeJobRun } from './jobs';

const NOW = new Date(2026, 11, 23, 12, 0, 0);
const at = (hoursAgo: number) => new Date(NOW.getTime() - hoursAgo * 3_600_000).toISOString();
const run = (status: HomeJobRun['status'], hoursAgo: number, over: Partial<HomeJobRun> = {}): HomeJobRun => ({
  id: `${status}-${hoursAgo}`,
  status,
  submittedAt: at(hoursAgo),
  startedAt: at(hoursAgo),
  finishedAt: status === 'running' || status === 'queued' ? undefined : at(hoursAgo - 0.01),
  stepsDone: 0,
  stepsTotal: 0,
  ...over,
});
const pipeline = (name: string, ...runs: HomeJobRun[]): HomeJob => ({ kind: 'pipeline', name, runs });
const label = (type: string) => ({ dataset_fetch: 'Fetch dataset' })[type] ?? type;
const cards = (...jobs: HomeJob[]) => toCards(jobs, label);
const headline = (...jobs: HomeJob[]) => verdict(cards(...jobs), NOW).headline;

describe('toCards', () => {
  it('describes a scheduled pipeline, a manual one and a one-off job', () => {
    const [a, b, c] = cards(
      { ...pipeline('daily'), scheduleText: 'every day at 02:00 UTC' },
      pipeline('manual'),
      { kind: 'job', name: 'dataset_fetch', target: 'zones', runs: [run('succeeded', 1)] },
    );
    expect([a.title, a.subtitle, a.state]).toEqual(['daily', 'Every day at 02:00 UTC', 'never']);
    expect(b.subtitle).toBe('Run by hand');
    expect([c.title, c.subtitle, c.fullName]).toEqual(['Fetch dataset', 'zones, run on its own', 'Fetch dataset for zones']);
  });
  it('treats a queued run as running', () => {
    expect(cards(pipeline('a', run('queued', 0)))[0].state).toBe('running');
  });
});

describe('arrangeCards', () => {
  it('puts failures first, then running work, then the newest, then what never ran', () => {
    const list = cards(
      pipeline('never'),
      pipeline('older', run('succeeded', 9)),
      pipeline('newer', run('succeeded', 2)),
      pipeline('going', run('running', 1)),
      pipeline('broken', run('failed', 30)),
    );
    expect(arrangeCards(list).map((c) => c.title)).toEqual(['broken', 'going', 'newer', 'older', 'never']);
  });
});

describe('verdict', () => {
  const ok = (n: string) => pipeline(n, run('succeeded', 2));
  it('says how the last day went in one sentence', () => {
    expect(headline(pipeline('a', run('failed', 1)), pipeline('b', run('running', 0)), ok('c'), ok('d'))).toBe('One failed, one running, the rest succeeded');
    expect(headline(ok('a'), ok('b'), ok('c'))).toBe('All three jobs succeeded');
    expect(headline(ok('a'), ok('b'))).toBe('Both jobs succeeded');
    expect(headline(ok('continents'))).toBe('continents succeeded');
    expect(headline(pipeline('continents', run('failed', 1)))).toBe('continents failed');
    expect(headline(pipeline('a', run('failed', 1)), pipeline('b', run('failed', 1)))).toBe('Both jobs failed');
    expect(headline(pipeline('a', run('failed', 1)), ok('b'))).toBe('One failed, one succeeded');
    expect(headline(pipeline('a', run('running', 1)))).toBe('a is running');
  });
  it('does not call stopped or partly failed work a success', () => {
    expect(headline(ok('a'), pipeline('b', run('cancelled', 1)))).toBe('One succeeded, one was stopped');
    expect(headline(pipeline('b', run('partial', 1)))).toBe('b finished with problems');
    expect(headline(ok('a'), ok('c'), pipeline('b', run('partial', 1)))).toBe('One finished with problems, the rest succeeded');
  });
  it('counts a job by its latest run, so a fixed failure is not a failure', () => {
    expect(headline(pipeline('a', run('succeeded', 1), run('failed', 3)))).toBe('a succeeded');
  });
  it('keeps an older failure in view without counting it in the last day', () => {
    const v = verdict(cards(ok('a'), pipeline('b', run('failed', 60))), NOW);
    expect(v.headline).toBe('a succeeded');
    expect(v.detail).toBe('In the last 24 hours. b failed before that and has not run since.');
    expect(verdict(cards(pipeline('b', run('failed', 60))), NOW).headline).toBe('Nothing ran in the last 24 hours');
  });
  it('counts a long run that ended within the day', () => {
    const long = run('failed', 30, { finishedAt: at(1) });
    expect(headline(pipeline('a', long))).toBe('a failed');
  });
});

describe('activity', () => {
  it('lists what happened, newest first, in words', () => {
    const list = activity(cards(pipeline('a', run('running', 1), run('failed', 5)), pipeline('b', run('succeeded', 3))), 10);
    expect(list.map((e) => e.text)).toEqual(['a started', 'b succeeded', 'a failed']);
    expect(activity(cards(pipeline('a', run('failed', 5), run('failed', 6))), 1)).toHaveLength(1);
  });
});

describe('whenLabel', () => {
  it('leaves out what is obvious', () => {
    expect(whenLabel(at(1), NOW)).toMatch(/^11:00/);
    expect(whenLabel(at(24), NOW)).toMatch(/^Yesterday, 12:00/);
    expect(whenLabel(at(24), NOW, true)).toMatch(/^yesterday at 12:00/);
    expect(whenLabel(at(24 * 5), NOW)).toMatch(/18/);
  });
});
