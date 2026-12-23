import { describe, expect, it } from 'vitest';
import type { QueryHistoryEntry } from './entities';
import { clearHistory, historyFor, MAX_PER_PROJECT, withEntry } from './history';

const e = (sql: string, project?: string): QueryHistoryEntry => ({ sql, project, ranAt: '', success: true });

describe('query history', () => {
  it('shows a project only its own queries, and old ones that name no project', () => {
    expect(historyFor([e('a', 'x'), e('b', 'y'), e('c')], 'x').map((h) => h.sql)).toEqual(['a', 'c']);
  });
  it('keeps the newest per project, so a busy one does not push out the others', () => {
    let all = [e('keep', 'y')];
    for (let i = 0; i < MAX_PER_PROJECT + 5; i++) all = withEntry(all, e(`q${i}`, 'x'));
    expect(historyFor(all, 'x')).toHaveLength(MAX_PER_PROJECT);
    expect(historyFor(all, 'x')[0].sql).toBe(`q${MAX_PER_PROJECT + 4}`);
    expect(historyFor(all, 'y').map((h) => h.sql)).toEqual(['keep']);
  });
  it('clears what the project shows and nothing else', () => {
    expect(clearHistory([e('a', 'x'), e('b', 'y'), e('c')], 'x').map((h) => h.sql)).toEqual(['b']);
  });
});
