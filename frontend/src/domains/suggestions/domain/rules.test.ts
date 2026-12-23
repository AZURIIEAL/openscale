import { describe, expect, it } from 'vitest';
import type { Suggestion } from './entities';
import { canDismiss, changePreview, kindLabel, replaces } from './rules';

const base: Suggestion = {
  id: 's1',
  projectId: 'p1',
  kind: 'saved_query',
  target: 'revenue',
  title: 'Monthly revenue',
  rationale: '',
  change: { sql: 'SELECT 1' },
  status: 'pending',
  proposedBy: { id: 'u1', name: 'Vic', email: 'vic@example.com' },
  createdAt: '2026-12-15T00:00:00Z',
};

describe('kindLabel', () => {
  it('says what a suggestion changes', () => {
    expect(kindLabel(base)).toBe('Saved query “revenue”');
    expect(kindLabel({ ...base, kind: 'dataset_rules', target: 'orders' })).toBe('Quality rules of “orders”');
    expect(kindLabel({ ...base, kind: 'pipeline', target: 'nightly' })).toBe('Pipeline “nightly”');
  });
});

describe('changePreview', () => {
  it('shows a saved query as its SQL and chart', () => {
    expect(changePreview({ ...base, change: { sql: 'SELECT a, b FROM t', chart: { type: 'bar', x: 'a', y: 'b' } } })).toBe(
      'SELECT a, b FROM t\n\n-- chart: bar of b by a',
    );
    expect(changePreview(base)).toBe('SELECT 1');
  });
  it('shows rules one per line', () => {
    const s: Suggestion = {
      ...base,
      kind: 'dataset_rules',
      change: { rules: [{ id: 'no_mass', tier: 'quarantine', when: 'mass IS NULL', note: 'missing' }, { id: 'neg', tier: 'reject', when: 'mass < 0' }] },
    };
    expect(changePreview(s)).toBe('quarantine  no_mass: mass IS NULL  -- missing\nreject  neg: mass < 0');
    expect(changePreview({ ...s, change: { rules: [] } })).toBe('(no rules: removes all of them)');
  });
  it('shows a pipeline as its schedule and steps', () => {
    const s: Suggestion = {
      ...base,
      kind: 'pipeline',
      change: { description: 'Nightly', schedule: '@daily', steps: [{ jobType: 'validate', params: { dataset: 'raw' } }, { jobType: 'sql_transform', params: {} }] },
    };
    expect(changePreview(s)).toBe('Nightly\nschedule: @daily\n1. validate {"dataset":"raw"}\n2. sql_transform');
  });
});

describe('canDismiss', () => {
  it('lets editors and the proposer dismiss a pending suggestion', () => {
    expect(canDismiss(base, 'u2', true)).toBe(true);
    expect(canDismiss(base, 'u1', false)).toBe(true);
    expect(canDismiss(base, 'u2', false)).toBe(false);
    expect(canDismiss({ ...base, status: 'applied' }, 'u1', true)).toBe(false);
  });
});

describe('replaces', () => {
  const now = {
    datasets: [{ name: 'trips', rules: [{ id: 'a', tier: 'reject', when: 'fare < 0' }, { id: 'b', tier: 'flag', when: 'km > 99' }] }],
    pipelines: [{ name: 'nightly', schedule: '0 6 * * *', steps: [] }],
    queries: [{ name: 'top', sql: 'select 1', chart: { type: 'number', y: 'n' } }],
  };
  it('names the rules that would go, since applying writes the whole list', () => {
    const r = replaces({ kind: 'dataset_rules', target: 'trips', change: { rules: [] } }, now);
    expect(r?.summary).toBe('Applying this replaces the 2 rules “trips” has now.');
    expect(r?.current).toContain('fare < 0');
    expect(r?.current).toContain('km > 99');
  });
  it('shows the pipeline or saved query of the same name', () => {
    expect(replaces({ kind: 'pipeline', target: 'nightly', change: {} }, now)?.current).toContain('0 6 * * *');
    expect(replaces({ kind: 'saved_query', target: 'top', change: {} }, now)).toEqual({
      summary: 'Applying this replaces the saved query “top”.',
      current: 'select 1\n\n-- chart: number of n',
    });
  });
  it('is nothing for something new', () => {
    expect(replaces({ kind: 'saved_query', target: 'fresh', change: {} }, now)).toBeUndefined();
    expect(replaces({ kind: 'dataset_rules', target: 'trips', change: {} }, { ...now, datasets: [{ name: 'trips', rules: [] }] })).toBeUndefined();
  });
});

describe('changePreview of a pipeline', () => {
  it('shows what each step waits for, and the parameters', () => {
    const text = changePreview({
      kind: 'pipeline',
      change: {
        parameters: [{ name: 'month', default: '2024-01' }],
        steps: [
          { id: 'fetch', jobType: 'fetch_url' },
          { id: 'clean', jobType: 'validate', dependsOn: ['fetch'] },
        ],
      },
    });
    expect(text).toContain('parameter month = 2024-01');
    expect(text).toContain('fetch: fetch_url');
    expect(text).toContain('clean: validate, after fetch');
  });
});
