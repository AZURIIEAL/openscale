import type { ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Sun, Moon } from 'lucide-react';
import { AssistantSettingsPanel } from '@/domains/assistant/ui/AssistantSettingsPanel';
import { useIsDemo, useSession } from '@/shared/auth/useAuth';
import { TabPanel, Tabs } from '@/shared/design-system/Tabs';
import { Panel } from '@/shared/design-system/Panel';
import { PanelHeader } from '@/shared/design-system/PanelHeader';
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

type Tab = 'appearance' | 'ai' | 'license';

/** Settings: how the console looks for you, the AI provider, and this
 * install's license. The tab is in the address, so links can open one. */
export function ConnectionsScreen() {
  const [params, setParams] = useSearchParams();
  const { user } = useSession();
  const demo = useIsDemo();
  const items: { value: Tab; label: string }[] = [
    { value: 'appearance', label: 'Appearance' },
    ...(user.isInstanceAdmin && !demo ? [{ value: 'ai' as const, label: 'AI' }] : []),
    { value: 'license', label: 'License' },
  ];
  const tab = items.find((i) => i.value === params.get('tab'))?.value ?? 'appearance';

  return (
    <div className="flex flex-col gap-5">
      <Tabs id="settings" label="Settings" items={items} value={tab} onChange={(t) => setParams(t === 'appearance' ? {} : { tab: t }, { replace: true })} />
      <TabPanel id="settings" value={tab}>
        {tab === 'appearance' && <Appearance />}
        {tab === 'ai' && <AssistantSettingsPanel />}
        {tab === 'license' && (
          <div className="max-w-3xl">
            <LicensePanel />
          </div>
        )}
      </TabPanel>
    </div>
  );
}

function Appearance() {
  const { themeOverride, accentId, chartStyle, uiScale, setDark, setAccent, setChartStyle, setUiScale } = useThemeStore();
  return (
    <Panel className="max-w-3xl p-5">
      <PanelHeader title="Appearance" intro="Only you see these; everyone has their own." />
      <div className="mt-3 flex flex-col">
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
        <SettingRow
          borderTop
          title="Accent"
          description={`${resolveAccentPreset(accentId).name}. Main actions and what is selected; running work stays lamp-coloured`}
          control={<ThemeColorPicker accentId={accentId} onSelect={setAccent} />}
        />
        <div className="pt-3.5" style={{ borderTop: '1px solid var(--border-subtle)' }}>
          <div style={{ fontWeight: 600, color: 'var(--text-heading)' }}>Chart style</div>
          <div className="mb-4 text-[13px]" style={{ color: 'var(--text-muted)' }}>
            Applies to every bar chart on Home and Dashboards
          </div>
          <ChartStylePicker value={chartStyle} onChange={setChartStyle} />
        </div>
      </div>
    </Panel>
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
      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3.5"
      style={borderTop ? { borderTop: '1px solid var(--border-subtle)' } : undefined}
    >
      <div>
        <div style={{ fontWeight: 600, color: 'var(--text-heading)' }}>{title}</div>
        <div className="text-[13px]" style={{ color: 'var(--text-muted)' }}>{description}</div>
      </div>
      {control}
    </div>
  );
}
