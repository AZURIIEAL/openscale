import type { LucideIcon } from 'lucide-react';

interface SegmentedItem<T extends string> {
  value: T;
  label: string;
  icon?: LucideIcon;
}

interface SegmentedToggleProps<T extends string> {
  items: SegmentedItem<T>[];
  value: T;
  onChange: (value: T) => void;
}

/** A small set of choices side by side, one of them on (Light / Dark). For
 * on or off, use Toggle. */
export function SegmentedToggle<T extends string>({ items, value, onChange }: SegmentedToggleProps<T>) {
  return (
    <div className="os-segmented">
      {items.map(({ value: v, label, icon: Icon }) => (
        <button key={v} type="button" aria-pressed={v === value} onClick={() => onChange(v)}>
          {Icon && <Icon size={15} strokeWidth={1.75} aria-hidden="true" />}
          {label}
        </button>
      ))}
    </div>
  );
}
