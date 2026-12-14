import { apiGet, apiPut } from '@/shared/api/httpClient';
import type { AppearanceSnapshot } from '@/app/theme-store';
import type { AppearanceGateway } from '../application/AppearanceGateway';

/**
 * Real adapter: calls the Go control-plane's GET/PUT /api/appearance-settings,
 * the signed-in person's own settings (the install's default until they
 * choose; see control-plane/internal/db/appearance_settings.go).
 */
export const httpAppearanceGateway: AppearanceGateway = {
  fetchSettings() {
    return apiGet<AppearanceSnapshot>('/api/appearance-settings');
  },
  saveSettings(settings) {
    return apiPut<AppearanceSnapshot>('/api/appearance-settings', settings);
  },
};
