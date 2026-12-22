import { useEffect } from 'react';
import { AppShell } from '@/shared/layout/AppShell';
import { useThemeStore } from './theme-store';
import { resolveAccentPreset } from './accent-presets';
import { useSystemHealthSummary } from '@/domains/system-health/application/useSystemHealthSummary';
import { useNotifications } from '@/domains/notifications/application/useNotifications';
import { useAppearanceSync } from '@/domains/connections/application/useAppearanceSync';

/**
 * Connects the presentational AppShell to its data sources: appearance
 * (Zustand, UI-local, persisted to sessionStorage *and* the control-plane's
 * DB -- see useAppearanceSync) and system health (TanStack Query, server
 * state). This is the container half of the container/presentational split
 * -- all the wiring lives here so AppShell itself stays a pure layout
 * component.
 *
 * The appearance pickers live on the Settings screen; this only applies the
 * chosen values to <html> (data-theme, the two accent values, --ui-scale)
 * for tokens.css and index.css to read.
 */
export function AppShellContainer() {
  useAppearanceSync();

  const { themeOverride, accentId, uiScale } = useThemeStore();
  const isDark = themeOverride === 'dark';

  const notifications = useNotifications();
  const { data: health } = useSystemHealthSummary();

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light');
  }, [isDark]);

  useEffect(() => {
    // tokens.css picks the one for the current theme and derives the rest.
    const { dark, light } = resolveAccentPreset(accentId);
    document.documentElement.style.setProperty('--accent-dark', dark);
    document.documentElement.style.setProperty('--accent-light', light);
  }, [accentId]);

  useEffect(() => {
    document.documentElement.style.setProperty('--ui-scale', String(uiScale));
  }, [uiScale]);

  return (
    <AppShell
      servicesUp={health?.services.filter((s) => s.status === 'good').length ?? 0}
      servicesTotal={health?.services.length ?? 0}
      systemStatus={health?.overallStatus ?? 'good'}
      notifications={notifications}
    />
  );
}
