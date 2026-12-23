import { describe, expect, it } from 'vitest';
import { bringBack, forgetAside, isEdited, parseDraft, replaceQuery, type QueryDraft } from './draft';

const saved = { id: '1', name: 'top', sql: 'select 1', updatedAt: '' };
const mine: QueryDraft = { sql: 'select country from co2 where co2 > 10' };

describe('replaceQuery', () => {
  it('puts work nobody saved aside instead of dropping it', () => {
    const next = replaceQuery(mine, { sql: saved.sql, loaded: saved });
    expect(next.sql).toBe('select 1');
    expect(next.aside).toEqual([{ sql: mine.sql, loaded: undefined }]);
    expect(bringBack(next)).toEqual({ sql: mine.sql, loaded: undefined, aside: undefined });
  });
  it('sets nothing aside for a starter, a blank or an unchanged saved query', () => {
    for (const d of [{ sql: undefined }, { sql: '  ' }, { sql: 'select *\nfrom co2\nlimit 20;' }, { sql: 'select * from "co2" limit 20;' }, { sql: saved.sql, loaded: saved }]) {
      expect(replaceQuery(d, { sql: 'select 2' }).aside).toBeUndefined();
    }
  });
  it('keeps what is already aside while browsing, or when asked twice', () => {
    const once = replaceQuery(mine, { sql: saved.sql, loaded: saved });
    expect(replaceQuery(once, { sql: 'select 2' }).aside?.[0].sql).toBe(mine.sql);
    expect(replaceQuery(once, { sql: saved.sql, loaded: saved })).toEqual(once);
  });
  it('swaps, so bringing one back does not lose the other', () => {
    const next = { ...replaceQuery(mine, { sql: 'select 2' }), sql: 'select 2 + 2' };
    expect(bringBack(next).aside?.[0].sql).toBe('select 2 + 2');
  });
  it('keeps every unsaved query, newest first, not just the last', () => {
    const second = { ...replaceQuery(mine, { sql: 'select 2' }), sql: 'select 2 + 2' };
    const third = replaceQuery(second, { sql: saved.sql, loaded: saved });
    expect(third.aside?.map((q) => q.sql)).toEqual(['select 2 + 2', mine.sql]);
    const back = bringBack(third);
    expect(back.sql).toBe('select 2 + 2');
    expect(forgetAside(third).aside?.map((q) => q.sql)).toEqual([mine.sql]);
    expect(bringBack(back)).toMatchObject({ sql: mine.sql, aside: [{ sql: 'select 2 + 2' }] });
  });
  it('sets the same text aside once', () => {
    const again = { ...replaceQuery(mine, { sql: 'select 2' }), sql: mine.sql };
    expect(replaceQuery(again, { sql: 'select 3' }).aside).toHaveLength(1);
  });
});

describe('isEdited', () => {
  it('compares with the saved query it came from', () => {
    expect(isEdited({ sql: 'select 1', loaded: saved })).toBe(false);
    expect(isEdited({ sql: 'select 1 ', loaded: saved })).toBe(false);
    expect(isEdited({ sql: 'select 9', loaded: saved })).toBe(true);
    expect(isEdited(mine)).toBe(false);
  });
});

describe('parseDraft', () => {
  it('ignores what it cannot read', () => {
    expect(parseDraft(null)).toEqual({ sql: undefined });
    expect(parseDraft('{bad')).toEqual({ sql: undefined });
    expect(parseDraft('[]')).toEqual({ sql: undefined });
    expect(parseDraft(JSON.stringify(mine)).sql).toBe(mine.sql);
    expect(parseDraft(JSON.stringify({ ...mine, aside: [{ sql: 'select 2' }, null, 3] })).aside).toEqual([{ sql: 'select 2' }]);
  });
});
