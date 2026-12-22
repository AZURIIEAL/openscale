import { Panel } from '@/shared/design-system/Panel';
import { ServiceHealthCard } from './ServiceHealthCard';
import { useSystemHealthSummary } from '../application/useSystemHealthSummary';
import { sortServicesForDisplay } from '../domain/rules';

/**
 * Reusable across domains -- Home renders this to open with "is everything
 * up," without needing to know anything about how service health is
 * fetched or modeled. That knowledge stays inside system-health.
 */
export function HealthStrip() {
  const { data, isLoading } = useSystemHealthSummary();

  return (
    <Panel>
      <header>
        <h2 className="os-heading m-0">Services</h2>
        <p className="m-0 mt-0.5 text-[13px]" style={{ color: 'var(--text-muted)' }}>Endpoint and response time</p>
      </header>
      <div className="mt-4 grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))' }}>
        {isLoading || !data ? (
          <div className="text-sm" style={{ color: 'var(--text-muted)' }}>
            Loading service health…
          </div>
        ) : (
          sortServicesForDisplay(data.services).map((service) => <ServiceHealthCard key={service.id} service={service} />)
        )}
      </div>
    </Panel>
  );
}
