import type { KeyboardEvent, ReactNode } from 'react';

interface TabsProps<T extends string> {
  /** Names the set, and links each tab to the panel `${id}-panel`. */
  id: string;
  label: string;
  items: { value: T; label: ReactNode }[];
  value: T;
  onChange: (value: T) => void;
}

/** Views of one thing. Arrow keys move between them. The content they switch
 * goes in a TabPanel with the same id. */
export function Tabs<T extends string>({ id, label, items, value, onChange }: TabsProps<T>) {
  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const at = items.findIndex((i) => i.value === value);
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: items.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const next = items[(to + items.length) % items.length];
    onChange(next.value);
    document.getElementById(`${id}-${next.value}`)?.focus();
  }
  return (
    <div role="tablist" aria-label={label} className="os-tabs" onKeyDown={onKeyDown}>
      {items.map((i) => (
        <button
          key={i.value}
          id={`${id}-${i.value}`}
          type="button"
          role="tab"
          aria-selected={i.value === value}
          aria-controls={`${id}-panel`}
          tabIndex={i.value === value ? 0 : -1}
          onClick={() => onChange(i.value)}
        >
          {i.label}
        </button>
      ))}
    </div>
  );
}

export function TabPanel({ id, value, className, children }: { id: string; value: string; className?: string; children: ReactNode }) {
  return (
    <div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${value}`} className={className}>
      {children}
    </div>
  );
}
