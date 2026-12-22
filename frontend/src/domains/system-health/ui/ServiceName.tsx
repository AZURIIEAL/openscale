import { ExternalLink } from 'lucide-react';
import type { ServiceHealth } from '../domain/entities';

/** A service's name; a link to its own console when it has one that answers. */
export function ServiceName({ service }: { service: ServiceHealth }) {
  if (!service.consoleUrl || service.status === 'crit') return <span style={{ color: 'var(--text-heading)' }}>{service.name}</span>;
  return (
    <a className="os-link inline-flex items-center gap-1.5" href={service.consoleUrl} target="_blank" rel="noopener noreferrer" title={`Open the ${service.name} console in a new tab`}>
      {service.name}
      <ExternalLink size={14} strokeWidth={1.75} aria-hidden="true" style={{ color: 'var(--text-muted)' }} />
    </a>
  );
}
