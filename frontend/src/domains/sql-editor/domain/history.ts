import type { QueryHistoryEntry } from './entities';

export const MAX_PER_PROJECT = 50;

/** Entries from before they named a project show in every one. */
const shows = (e: QueryHistoryEntry, project: string) => e.project === undefined || e.project === project;

export function historyFor(entries: QueryHistoryEntry[], project: string): QueryHistoryEntry[] {
  return entries.filter((e) => shows(e, project)).slice(0, MAX_PER_PROJECT);
}

/** Adds the newest entry, dropping its own project's oldest past the limit. */
export function withEntry(entries: QueryHistoryEntry[], entry: QueryHistoryEntry): QueryHistoryEntry[] {
  let kept = 0;
  return [entry, ...entries].filter((e) => e.project !== entry.project || ++kept <= MAX_PER_PROJECT);
}

export function clearHistory(entries: QueryHistoryEntry[], project: string): QueryHistoryEntry[] {
  return entries.filter((e) => !shows(e, project));
}
