import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiSend } from '@/shared/api/httpClient';
import type { LicenseState } from './entities';

const LICENSE_KEY = ['license'] as const;

/** The install's license: plan, paid seats, dates. */
export function useLicense() {
  return useQuery({ queryKey: LICENSE_KEY, queryFn: () => apiGet<LicenseState>('/api/license') });
}

/** An instance admin installs a license key. */
export function useInstallLicense() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (key: string) => apiSend('PUT', '/api/license', { key }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: LICENSE_KEY }),
  });
}

/** Seats change when people are invited, promoted or removed. */
export function useRefreshLicense() {
  const queryClient = useQueryClient();
  return () => void queryClient.invalidateQueries({ queryKey: LICENSE_KEY });
}
