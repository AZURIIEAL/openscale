import { useCallback, useEffect, useMemo, useState } from 'react';
import { useCurrentProject } from '@/shared/project/useCurrentProject';
import type { QueryHistoryEntry } from '../domain/entities';
import { clearHistory, historyFor, withEntry } from '../domain/history';

const STORAGE_KEY = 'openscale-query-history';

function loadHistory(): QueryHistoryEntry[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
    return Array.isArray(parsed) ? (parsed as QueryHistoryEntry[]) : [];
  } catch {
    return [];
  }
}

/** What was run in this project from this browser, newest first. The
 * control-plane keeps no query history, so it lives in localStorage. */
export function useQueryHistory() {
  const { slug } = useCurrentProject();
  const [all, setAll] = useState<QueryHistoryEntry[]>(loadHistory);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
    } catch {
      // Storage full or unavailable: the history won't outlive the page.
    }
  }, [all]);

  const entries = useMemo(() => historyFor(all, slug), [all, slug]);
  const addEntry = useCallback((entry: QueryHistoryEntry) => setAll((current) => withEntry(current, { ...entry, project: slug })), [slug]);
  const clear = useCallback(() => setAll((current) => clearHistory(current, slug)), [slug]);

  return { entries, addEntry, clear };
}
