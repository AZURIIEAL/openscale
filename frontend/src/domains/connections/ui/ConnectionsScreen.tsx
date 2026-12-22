import type { ReactNode } from 'react';
import { Sun, Moon } from 'lucide-react';
import { Panel } from '@/shared/design-system/Panel';
import { SegmentedToggle } from '@/shared/design-system/SegmentedToggle';
import { useThemeStore } from '@/app/theme-store';
import { resolveAccentPreset } from '@/app/accent-presets';
import { ThemeColorPicker } from './ThemeColorPicker';
import { FontSizeStepper } from './FontSizeStepper';
import { ChartStylePicker } from './ChartStylePicker';
import { LicensePanel } from '@/shared/license/LicensePanel';

const THEME_ITEMS = [
  { value: 'light' as const, label: 'Light', icon: Sun },
  { value: 'dark' as const, label: 'Dark', icon: Moon },
];

/** Settings: how the console looks for you, and this install's license. */
export function ConnectionsScreen() {
  const {
    themeOverride,
    accentId,
    chartStyle,
    uiScale,
    setDark,
    setAccent,
    setChartStyle,
    setUiScale,
  } = useThemeStore();
  const selectedAccentName = resolveAccentPreset(accentId).name;

  return (
    <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[1.4fr_1fr]">
      <div className="flex flex-col gap-5">
        <Panel>
          <SectionHeader title="Chart style" subtitle="Applies to every bar chart on Home and Dashboards" />
          <div className="mt-4">
            <ChartStylePicker value={chartStyle} onChange={setChartStyle} />
          </div>
        </Panel>
      </div>

      <div className="flex flex-col gap-5">
        <Panel>
          <SectionHeader title="Appearance" />
          <div className="mt-3 flex flex-col gap-1">
            <SettingRow
              title="Theme"
              description="Dark for long sessions, light for bright rooms"
              control={<SegmentedToggle items={THEME_ITEMS} value={themeOverride} onChange={(v) => setDark(v === 'dark')} />}
            />
            <SettingRow
              borderTop
              title="Text size"
              description="Scales all text and UI elements"
              control={<FontSizeStepper value={uiScale} onChange={setUiScale} />}
            />
          </div>
        </Panel>

        <Panel>
          <SectionHeader title="Accent" subtitle="The color of main actions and what is selected" />
          <div className="mt-4">
            <ThemeColorPicker accentId={accentId} onSelect={setAccent} />
          </div>
          <p className="text-wrap-pretty" style={{ margin: '16px 0 0', fontSize: 13, color: 'var(--text-muted)' }}>
            Currently <b style={{ color: 'var(--text-heading)', fontWeight: 600 }}>{selectedAccentName}</b>. Running work stays lamp-colored
            whichever you choose.
          </p>
        </Panel>

        <LicensePanel />
      </div>
    </div>
  );
}

function SectionHeader({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <header>
      <h2 className="os-heading m-0">{title}</h2>
      {subtitle && <p style={{ margin: '3px 0 0', fontSize: 13, color: 'var(--text-muted)' }}>{subtitle}</p>}
    </header>
  );
}

function SettingRow({
  title,
  description,
  control,
  borderTop = false,
}: {
  title: string;
  description: string;
  control: ReactNode;
  borderTop?: boolean;
}) {
  return (
    <div
      className="flex items-center justify-between gap-4 py-3.5"
      style={borderTop ? { borderTop: '1px solid var(--border-subtle)' } : undefined}
    >
      <div>
        <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-body)' }}>{title}</div>
        <div style={{ marginTop: 2, fontSize: 13, color: 'var(--text-muted)' }}>{description}</div>
      </div>
      {control}
    </div>
  );
}
