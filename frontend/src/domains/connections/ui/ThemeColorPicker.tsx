import { Check } from 'lucide-react';
import { ACCENT_PRESETS } from '@/app/accent-presets';
import { useThemeStore } from '@/app/theme-store';

interface ThemeColorPickerProps {
  accentId: string;
  onSelect: (id: string) => void;
}

/** The accents, each shown in the value it has in the current theme. */
export function ThemeColorPicker({ accentId, onSelect }: ThemeColorPickerProps) {
  const theme = useThemeStore((s) => s.themeOverride);
  return (
    <div className="flex flex-wrap gap-2.5">
      {ACCENT_PRESETS.map((preset) => {
        const selected = preset.id === accentId;
        return (
          <button
            key={preset.id}
            type="button"
            title={preset.name}
            aria-label={`Use ${preset.name} accent`}
            aria-pressed={selected}
            onClick={() => onSelect(preset.id)}
            className="flex h-9 w-9 items-center justify-center rounded-full cursor-pointer"
            style={{
              background: preset[theme],
              boxShadow: selected ? '0 0 0 2px var(--surface-card), 0 0 0 4px var(--text-heading)' : 'none',
            }}
          >
            {selected && <Check size={14} color="var(--text-on-brand)" strokeWidth={3} />}
          </button>
        );
      })}
    </div>
  );
}
