import type { CSSProperties } from 'react';
import { Panel } from '@/shared/design-system/Panel';
import { DeltaChip } from '@/shared/design-system/DeltaChip';
import { ConsoleBarChart } from '@/shared/design-system/ConsoleBarChart';
import { useThemeStore } from '@/app/theme-store';
import { ContainerLoadMeters } from './ContainerLoadMeters';
import type { ActivityTrend, ResourceGauge } from '../domain/entities';

interface GaugeRowProps {
  gauges: ResourceGauge[];
  activityTrend: ActivityTrend;
}

/** "Container Load" (live memory/CPU meters) side by side with "Job
 * Activity" (runs per day, failures alongside) -- the two-column header row. */
export function GaugeRow({ gauges, activityTrend }: GaugeRowProps) {
  const chartStyle = useThemeStore((s) => s.chartStyle);
  const positive = !activityTrend.changeLabel.includes('▼');

  const chartData = activityTrend.values.map((v, i) => ({
    label: activityTrend.labels[i]?.slice(5) ?? String(i + 1),
    a: v,
    b: activityTrend.failed[i] ?? 0,
  }));

  return (
    <div className="home-usage grid grid-cols-1 gap-4">
      <Panel>
        <header>
          <h2 className="os-heading m-0">Runs per day</h2>
          <p className="m-0 mt-0.5 text-[13px]" style={{ color: 'var(--text-muted)' }}>Last 14 days</p>
        </header>
        <div className="my-3 flex flex-wrap items-baseline gap-x-2.5">
          <span className="os-tabular-nums" style={{ fontSize: 28, fontWeight: 600, letterSpacing: '-0.02em' }}>
            {activityTrend.totalLabel}
          </span>
          {activityTrend.changeLabel && (
            <DeltaChip value={activityTrend.changeLabel.replace(/[▲▼]\s*/, '')} direction={positive ? 'up' : 'down'} caption="than last week" />
          )}
        </div>
        {/* Failures are red, so runs stay neutral: a red or orange accent
            would hide them. */}
        <div style={{ '--chart-primary': 'var(--history)', '--chart-secondary': 'var(--danger)' } as CSSProperties}>
          <ConsoleBarChart data={chartData} seriesLabels={['Runs', 'Failed']} variant={chartStyle} height={180} />
        </div>
      </Panel>

      <Panel>
        <header>
          <h2 className="os-heading m-0">CPU and memory</h2>
          <p className="m-0 mt-0.5 text-[13px]" style={{ color: 'var(--text-muted)' }}>Live, across every running service</p>
        </header>
        <div className="mt-4">
          <ContainerLoadMeters gauges={gauges} variant={chartStyle} />
        </div>
      </Panel>
    </div>
  );
}
