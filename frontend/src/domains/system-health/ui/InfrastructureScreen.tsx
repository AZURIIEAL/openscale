import { Loading, Notice } from '@/shared/design-system/Notice';
import { Panel } from '@/shared/design-system/Panel';
import { PanelHeader } from '@/shared/design-system/PanelHeader';
import { StatusPill } from '@/shared/design-system/StatusPill';
import { useSystemHealthSummary } from '../application/useSystemHealthSummary';
import { sortServicesForDisplay } from '../domain/rules';
import { ServiceControlButtons } from './ServiceControlButtons';
import { ServiceName } from './ServiceName';

const LABEL = { good: 'Up', warn: 'Needs a look', crit: 'Down' } as const;

/** Every container of the install: whether it answers, its own console
 * where it has one, and restart and stop for the people who administer it. */
export function InfrastructureScreen() {
  const { data, isLoading, isError } = useSystemHealthSummary();
  const down = data?.services.filter((s) => s.status !== 'good').length ?? 0;

  return (
    <Panel className="flex flex-col gap-4 p-5">
      <PanelHeader
        title="Services"
        intro={data && `${data.services.length} containers. ${down === 0 ? 'All of them are up.' : `${down} need${down === 1 ? 's' : ''} a look.`}`}
      />
      {isLoading && <Loading>Checking the services</Loading>}
      {isError && <Notice>Couldn’t check the services. The control-plane isn’t answering.</Notice>}
      {data && (
        <ul className="m-0 flex list-none flex-col p-0">
          {sortServicesForDisplay(data.services).map((service) => (
            <li key={service.id} className="flex items-center gap-x-4 py-2" style={{ borderTop: '1px solid var(--border-subtle)', minHeight: 53 }}>
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-0.5">
                <span className="w-44 font-semibold">
                  <ServiceName service={service} />
                </span>
                <span className="w-32">
                  <StatusPill status={service.status}>{LABEL[service.status]}</StatusPill>
                </span>
                <span className="os-tabular-nums min-w-0 flex-1 basis-40 text-[13px] [overflow-wrap:anywhere]" style={{ color: 'var(--text-muted)' }}>
                  {service.detail}
                </span>
              </div>
              <ServiceControlButtons service={service} />
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
