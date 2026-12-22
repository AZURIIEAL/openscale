import type { ColumnType, ColumnTypes, Dataset } from './entities';

export const COLUMN_TYPES: { value: ColumnType; label: string }[] = [
  { value: 'VARCHAR', label: 'Text' },
  { value: 'BIGINT', label: 'Whole number' },
  { value: 'DOUBLE', label: 'Decimal number' },
  { value: 'BOOLEAN', label: 'True / false' },
  { value: 'DATE', label: 'Date' },
  { value: 'TIMESTAMP', label: 'Date and time' },
];

/** Sets one column's type; null goes back to the inferred one. */
export function withColumnType(types: ColumnTypes, column: string, to: ColumnType | null): ColumnTypes {
  const rest = Object.fromEntries(Object.entries(types).filter(([name]) => name !== column));
  return to === null ? rest : { ...rest, [column]: to };
}

/** Columns whose choice differs between two sets. */
export function changedColumns(saved: ColumnTypes, draft: ColumnTypes): string[] {
  const names = new Set([...Object.keys(saved), ...Object.keys(draft)]);
  return [...names].filter((n) => saved[n] !== draft[n]).sort();
}

/** Drops choices for columns the files no longer have: the server refuses
 * a name it doesn't know, so one would block every later change. */
export function forExistingColumns(types: ColumnTypes, columns: Dataset['columns']): ColumnTypes {
  const known = new Set(columns.map((c) => c.name));
  return Object.fromEntries(Object.entries(types).filter(([name]) => known.has(name)));
}

/** Why the types can't be changed here, or null when they can. */
export function lockedReason(dataset: Dataset, canWrite: boolean): string | null {
  if (!canWrite) return '';
  if (dataset.source.kind === 'derived') return `Written by ${dataset.source.job ?? 'a job'}; change the types there, e.g. with CAST.`;
  if (dataset.status === 'pending') return 'Types can be changed once the dataset has loaded.';
  return null;
}

/** Values per column that didn't fit the chosen type and were left empty. */
export function misfits(dataset: Dataset): Record<string, number> {
  return Object.fromEntries((dataset.profile?.columns ?? []).filter((c) => c.misfits).map((c) => [c.name, c.misfits as number]));
}
