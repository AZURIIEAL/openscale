import { useEffect, useState } from 'react';
import { clampSplit, SPLIT_DEFAULT } from '../domain/split';

const KEY = 'openscale-sql-layout';

interface EditorLayout {
  /** Is the side panel showing? */
  side: boolean;
  /** The query's share of the height, in percent. */
  split: number;
}

/** Room for the side panel beside the query; matches sql-editor.css. */
export const isWide = () => window.matchMedia('(min-width: 1100px)').matches;

function load(): EditorLayout {
  // On a narrow screen the side panel would push the query off the screen.
  const roomy = isWide();
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<EditorLayout>;
    return { side: roomy && saved.side !== false, split: clampSplit(saved.split ?? SPLIT_DEFAULT) };
  } catch {
    return { side: roomy, split: SPLIT_DEFAULT };
  }
}

/** The SQL Editor's layout, remembered in this browser. */
export function useEditorLayout() {
  const [layout, setLayout] = useState(load);
  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(layout));
    } catch {
      // Storage unavailable: the layout just isn't remembered.
    }
  }, [layout]);
  return {
    ...layout,
    setSide: (side: boolean) => setLayout((l) => ({ ...l, side })),
    setSplit: (split: number) => setLayout((l) => ({ ...l, split: clampSplit(split) })),
  };
}
