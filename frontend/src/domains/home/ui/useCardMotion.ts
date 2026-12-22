import { useLayoutEffect, useRef } from 'react';
import type { CardState } from '../domain/jobs';

/**
 * Home's one piece of motion. When a job starts, its card lights up; when
 * it ends, the light goes out and the card slides to its new place. Cards
 * are found by `data-card`, so this also works when React moves them.
 */
export function useCardMotion(states: { key: string; state: CardState }[]) {
  const grid = useRef<HTMLDivElement>(null);
  const before = useRef(new Map<string, { x: number; y: number; background: string; state: CardState }>());
  const signature = states.map((s) => `${s.key}:${s.state}`).join('|');

  useLayoutEffect(() => {
    if (!grid.current) return;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const ease = 'cubic-bezier(0.16, 1, 0.3, 1)';
    const next: typeof before.current = new Map();
    const zero = grid.current.getBoundingClientRect();
    const scale = zero.width / (grid.current.offsetWidth || 1); // the text-size setting zooms the page
    for (const el of grid.current.querySelectorAll<HTMLElement>('[data-card]')) {
      const key = el.dataset.card ?? '';
      const state = states.find((s) => s.key === key)?.state ?? 'never';
      const box = el.getBoundingClientRect();
      const now = { x: (box.left - zero.left) / scale, y: (box.top - zero.top) / scale, background: getComputedStyle(el).backgroundColor, state };
      const old = before.current.get(key);
      if (old && !still) {
        if (old.x !== now.x || old.y !== now.y) {
          el.animate([{ transform: `translate(${old.x - now.x}px, ${old.y - now.y}px)` }, { transform: 'none' }], { duration: 420, easing: ease });
        }
        if ((old.state === 'running') !== (state === 'running')) {
          el.animate([{ backgroundColor: old.background }, { backgroundColor: now.background }], { duration: 700, easing: ease });
        }
      }
      next.set(key, now);
    }
    before.current = next;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- signature stands for states
  }, [signature]);

  return grid;
}
