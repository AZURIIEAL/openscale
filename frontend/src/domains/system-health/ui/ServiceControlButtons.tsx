import { Play, RotateCw, Square } from 'lucide-react';
import { IconButton } from '@/shared/design-system/IconButton';
import { useServiceControl } from '../application/useServiceControl';
import type { ServiceHealth } from '../domain/entities';
import { apiErrorMessage } from '@/shared/auth/rules';
import { useSession } from '@/shared/auth/useAuth';

/**
 * Restart + start/stop controls for one service row. Each instance owns
 * its own mutation (via useServiceControl), so restarting Kafka doesn't
 * disable Redis's buttons -- state is per-row, not global. Only instance
 * admins see them, and only on installs that allow container controls.
 */
export function ServiceControlButtons({ service }: { service: ServiceHealth }) {
  const { user, infraControls } = useSession();
  if (!user.isInstanceAdmin || !infraControls) return null;
  return <Controls service={service} />;
}

function Controls({ service }: { service: ServiceHealth }) {
  const { mutate, isPending, variables, error } = useServiceControl();
  const pendingAction = isPending ? variables?.action : undefined;
  const icon = { size: 16, strokeWidth: 1.75, 'aria-hidden': true } as const;

  return (
    <div className="flex flex-none items-center gap-1">
      {error && (
        <span className="max-w-60 text-right text-[12px]" role="alert" style={{ color: 'var(--danger)' }}>
          {apiErrorMessage(error)}
        </span>
      )}
      <IconButton label={`Restart ${service.name}`} disabled={isPending} onClick={() => mutate({ serviceId: service.id, action: 'restart' })}>
        <RotateCw {...icon} className={pendingAction === 'restart' ? 'animate-spin' : undefined} />
      </IconButton>
      {service.running ? (
        <IconButton
          label={`Stop ${service.name}`}
          disabled={isPending}
          onClick={() => {
            if (window.confirm(`Stop ${service.name}? Whatever depends on it stops working until it is started again.`)) {
              mutate({ serviceId: service.id, action: 'stop' });
            }
          }}
        >
          <Square {...icon} />
        </IconButton>
      ) : (
        <IconButton label={`Start ${service.name}`} disabled={isPending} onClick={() => mutate({ serviceId: service.id, action: 'start' })}>
          <Play {...icon} />
        </IconButton>
      )}
    </div>
  );
}
