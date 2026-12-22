import { describe, expect, it } from 'vitest';
import { changedColumns, forExistingColumns, lockedReason, misfits, withColumnType } from './columnTypes';
import type { Dataset } from './entities';

const ds = (over: Partial<Dataset> = {}): Dataset => ({
  id: 'id', projectId: 'p', name: 'orders', layer: 'bronze', status: 'ready', source: { kind: 'upload' },
  columns: [{ name: 'code', type: 'DOUBLE' }], columnTypes: {}, rules: [], createdAt: '', updatedAt: '', ...over,
});

describe('withColumnType / changedColumns', () => {
  it('sets, replaces and clears without touching the original', () => {
    const saved = { code: 'VARCHAR' } as const;
    expect(withColumnType(saved, 'day', 'DATE')).toEqual({ code: 'VARCHAR', day: 'DATE' });
    expect(withColumnType(saved, 'code', 'BIGINT')).toEqual({ code: 'BIGINT' });
    expect(withColumnType(saved, 'code', null)).toEqual({});
    expect(saved).toEqual({ code: 'VARCHAR' });
  });
  it('lists what differs', () => {
    expect(changedColumns({ a: 'DATE', b: 'DATE' }, { b: 'DATE' })).toEqual(['a']);
    expect(changedColumns({ a: 'DATE' }, { a: 'VARCHAR', c: 'DATE' })).toEqual(['a', 'c']);
    expect(changedColumns({ a: 'DATE' }, { a: 'DATE' })).toEqual([]);
  });
});

it('drops choices for columns that are gone', () => {
  expect(forExistingColumns({ code: 'VARCHAR', gone: 'DATE' }, ds().columns)).toEqual({ code: 'VARCHAR' });
});

it('explains when types are locked', () => {
  expect(lockedReason(ds(), true)).toBeNull();
  expect(lockedReason(ds(), false)).toBe('');
  expect(lockedReason(ds({ source: { kind: 'derived', job: 'validate' } }), true)).toContain('validate');
  expect(lockedReason(ds({ status: 'pending' }), true)).toContain('loaded');
  expect(lockedReason(ds({ status: 'failed' }), true)).toBeNull();
});

it('reads misfits from the profile', () => {
  expect(misfits(ds())).toEqual({});
  const col = { name: 'code', type: 'BIGINT', nullCount: 3, nullShare: 0.1 };
  expect(misfits(ds({ profile: { rowCount: 30, columns: [{ ...col, misfits: 3 }, { ...col, name: 'b' }] } }))).toEqual({ code: 3 });
});
