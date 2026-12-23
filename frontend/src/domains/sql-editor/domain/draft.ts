import type { SavedQuery } from './entities';

/** A query as it stands in the editor, and the saved one it came from. */
export interface QueryText {
  /** Undefined until something is typed or loaded: the editor then offers
   * its starter query. */
  sql: string | undefined;
  loaded?: SavedQuery;
}

/** What the SQL Editor holds for a project, so leaving the screen (or
 * loading another query) never drops work. */
export interface QueryDraft extends QueryText {
  /** Unsaved work that other queries took the place of, newest first. */
  aside?: QueryText[];
}

/** The queries OpenScale writes itself: nothing is lost with them. */
const STARTER = /^select \*\s+from \S+\s+limit 20;?$/i;

const same = (a: string | undefined, b: string | undefined) => (a ?? '').trim() === (b ?? '').trim();

/** Changed since it was loaded from a saved query. */
export function isEdited(d: QueryText): boolean {
  return d.loaded !== undefined && !same(d.sql, d.loaded.sql);
}

function isWork(d: QueryText): boolean {
  const text = (d.sql ?? '').trim();
  return text !== '' && !STARTER.test(text) && !(d.loaded && !isEdited(d));
}

const textOf = (d: QueryText): QueryText => ({ sql: d.sql, loaded: d.loaded });

const some = (list: QueryText[]) => (list.length > 0 ? list : undefined);

/** `aside` with the editor's query in front, if it is work. */
function withWork(d: QueryText, aside: QueryText[] = []): QueryText[] | undefined {
  return some(isWork(d) ? [textOf(d), ...aside.filter((q) => !same(q.sql, d.sql))] : aside);
}

/** Puts another query in the editor, setting unsaved work aside. */
export function replaceQuery(d: QueryDraft, next: QueryText): QueryDraft {
  return { sql: next.sql, loaded: next.loaded, aside: same(d.sql, next.sql) ? d.aside : withWork(d, d.aside) };
}

/** Puts the query set aside last back in. Work it takes the place of goes to
 * the end, so asking again goes through them all. */
export function bringBack(d: QueryDraft): QueryDraft {
  if (!d.aside?.length) return d;
  const [last, ...rest] = d.aside;
  const others = rest.filter((q) => !same(q.sql, d.sql));
  return { ...last, aside: some(isWork(d) ? [...others, textOf(d)] : rest) };
}

/** Drops the query set aside last. */
export function forgetAside(d: QueryDraft): QueryDraft {
  return { ...d, aside: some(d.aside?.slice(1) ?? []) };
}

/** A stored draft, or an empty one when it can't be read. */
export function parseDraft(raw: string | null): QueryDraft {
  try {
    const d = JSON.parse(raw ?? '') as Partial<QueryDraft> | null;
    if (d && typeof d.sql === 'string') {
      const aside = Array.isArray(d.aside) ? d.aside.filter((q) => typeof q?.sql === 'string') : [];
      return { sql: d.sql, loaded: d.loaded, aside: some(aside) };
    }
  } catch {
    // Nothing stored, or not ours.
  }
  return { sql: undefined };
}
