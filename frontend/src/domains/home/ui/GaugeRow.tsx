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
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,0.95fr)_minmax(0,2.2fr)]">
      <Panel>
        <header>
          <h3 style={{ margin: 0, fontSize: 18, fontWeight: 700, letterSpacing: '-0.015em', color: 'var(--text-heading)' }}>Container Load</h3>
          <p style={{ margin: '6px 0 0', fontSize: 14, color: 'var(--text-muted)' }}>Live, across every running service</p>
        </header>
        {/* This panel stretches to match Job Activity's height (the grid
           row no longer clips it to its own content via items-start,
           which left a gap of bare canvas below a shorter Container Load
           on compact meter treatments like ticks/grid); any surplus height
           just settles below the meters rather than being distributed
           around them, which read as the content floating unanchored from
           its own header. */}
        <div className="mt-4">
          <ContainerLoadMeters gauges={gauges} variant={chartStyle} />
        </div>
      </Panel>

      <Panel>
        <header>
          <h3 style={{ margin: 0, fontSize: 18, fontWeight: 700, letterSpacing: '-0.015em', color: 'var(--text-heading)' }}>Job Activity</h3>
          <p style={{ margin: '6px 0 0', fontSize: 14, color: 'var(--text-muted)' }}>Last 14 days</p>
        </header>
        <div className="my-3 flex items-baseline gap-2.5">
          <span className="os-tabular-nums" style={{ fontSize: 28, fontWeight: 700, letterSpacing: '-0.02em' }}>
            {activityTrend.totalLabel}
          </span>
          {activityTrend.changeLabel && (
            <DeltaChip value={activityTrend.changeLabel.replace(/[▲▼]\s*/, '')} direction={positive ? 'up' : 'down'} caption="than last week" />
          )}
        </div>
        {/* The second series is failures here, so it takes the failed color. */}
        <div style={{ '--chart-secondary': 'var(--danger)' } as CSSProperties}>
          <ConsoleBarChart data={chartData} seriesLabels={['Runs', 'Failed']} variant={chartStyle} height={180} />
        </div>
      </Panel>
    </div>
  );
}
