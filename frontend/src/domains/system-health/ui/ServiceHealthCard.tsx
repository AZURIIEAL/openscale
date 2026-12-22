import { Led } from '@/shared/design-system/Led';
import type { ServiceHealth } from '../domain/entities';
import { ServiceName } from './ServiceName';

/** One service on Home: whether it is up, its name, how fast it answered. */
export function ServiceHealthCard({ service }: { service: ServiceHealth }) {
  return (
    <div className="os-well flex min-h-[44px] items-center justify-between gap-3 px-3 py-2">
      <span className="flex min-w-0 items-center gap-2.5 font-semibold">
        <Led status={service.status} label={`${service.name}: ${service.status}`} />
        <ServiceName service={service} />
      </span>
      <span className="os-tabular-nums text-right text-[12px]" style={{ color: 'var(--text-muted)' }}>
        {service.detail}
      </span>
    </div>
  );
}
