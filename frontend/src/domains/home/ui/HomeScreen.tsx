import { AiAccessPanel } from '@/shared/project/AiAccessPanel';
import { HealthStrip } from '@/domains/system-health/ui/HealthStrip';
import { useHomeOverview } from '../application/useHomeOverview';
import { useContainerStats } from '../application/useContainerStats';
import { toLiveGauges } from '../domain/rules';
import { JobsOverview } from './JobsOverview';
import { StatsRow } from './StatsRow';
import { GaugeRow } from './GaugeRow';
import { ContainerImageTable } from './ContainerImageTable';
import { RecentRunsTable } from './RecentRunsTable';
import './home.css';

/**
 * Home answers "did my work succeed?" first: the verdict, a card per job
 * and the latest activity. What the project holds and how the machine is
 * doing come below. Each part loads and fails on its own, so a slow Docker
 * daemon never hides a failed run.
 */
export function HomeScreen() {
  const { data, isError } = useHomeOverview();
  // Polled more often than the overview, so the meters read as live.
  const { data: liveStats } = useContainerStats();

  return (
    <div className="flex flex-col gap-5">
      <JobsOverview datasets={data?.projectDatasets} />
      {data ? (
        <>
          <StatsRow stats={data.stats} />
          <GaugeRow gauges={liveStats ? toLiveGauges(liveStats.totals) : data.gauges} activityTrend={data.activityTrend} />
        </>
      ) : (
        !isError && (
          <p className="m-0" style={{ color: 'var(--text-muted)' }}>
            Loading the project’s figures…
          </p>
        )
      )}
      <HealthStrip />
      {liveStats ? <ContainerImageTable containers={liveStats.containers} /> : null}
      {data && data.recentRuns.length > 0 && <RecentRunsTable runs={data.recentRuns} />}
      <AiAccessPanel />
    </div>
  );
}
