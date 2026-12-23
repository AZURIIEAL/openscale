import { useEffect, useState } from 'react';
import { useCurrentProject } from '@/shared/project/useCurrentProject';
import { parseDraft, type QueryDraft } from '../domain/draft';

const storageKey = (slug: string) => `openscale-sql-draft:${slug}`;

function stored(slug: string): string | null {
  try {
    return sessionStorage.getItem(storageKey(slug));
  } catch {
    return null;
  }
}

/** The project's query in progress. It is kept for this browser tab, so
 * leaving the screen, or refreshing it, doesn't lose it. */
export function useQueryDraft() {
  const { slug } = useCurrentProject();
  const [draft, setDraft] = useState<QueryDraft>(() => parseDraft(stored(slug)));

  useEffect(() => {
    try {
      if (draft.sql !== undefined) sessionStorage.setItem(storageKey(slug), JSON.stringify(draft));
    } catch {
      // Storage unavailable or full: the draft lasts while the screen is open.
    }
  }, [slug, draft]);

  return [draft, setDraft] as const;
}
