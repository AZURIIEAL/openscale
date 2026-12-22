import { Loading, Notice } from '@/shared/design-system/Notice';
import { Panel } from '@/shared/design-system/Panel';
import { PanelHeader } from '@/shared/design-system/PanelHeader';
import { ServiceHealthCard } from './ServiceHealthCard';
import { useSystemHealthSummary } from '../application/useSystemHealthSummary';
import { sortServicesForDisplay } from '../domain/rules';

/**
 * Reusable across domains -- Home renders this to open with "is everything
 * up," without needing to know anything about how service health is
 * fetched or modeled. That knowledge stays inside system-health.
 */
export function HealthStrip() {
  const { data, isLoading, isError } = useSystemHealthSummary();

  return (
    <Panel className="flex flex-col gap-4 p-5">
      <PanelHeader title="Services" intro="Endpoint and response time" />
      {isLoading && <Loading>Checking the services</Loading>}
      {isError && <Notice>Couldn’t check the services. The control-plane isn’t answering.</Notice>}
      {data && (
        <div className="grid gap-2.5" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))' }}>
          {sortServicesForDisplay(data.services).map((service) => (
            <ServiceHealthCard key={service.id} service={service} />
          ))}
        </div>
      )}
    </Panel>
  );
}
