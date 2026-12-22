import { formatCount } from '@/domains/dashboards/domain/rules';
import { formatBytes } from '@/domains/data-catalog/domain/rules';
import type { ActivityTrend, GaugeColor, HomeStat, ProjectHomeStats, ResourceGauge, ResourceTotals } from './entities';

/** 1 GiB in bytes -- byte counts from the control-plane are always binary
 * (Docker/cgroup convention), so formatting uses 1024-based units. */
const GIB = 1024 ** 3;

export function formatGiB(bytes: number): string {
  return (bytes / GIB).toFixed(1);
}

/** Same accent/warn/crit thresholds used across the dashboard: comfortable
 * under 60%, worth watching from 60-85%, critical above that. */
function colorForPercent(percent: number): GaugeColor {
  if (percent >= 85) return 'crit';
  if (percent >= 60) return 'warn';
  return 'accent';
}

/**
 * Turns the live Docker stats snapshot's host-wide totals into the two
 * gauges the Home screen renders in place of the old driver-memory/
 * shuffle-load mocks -- real RAM and CPU utilization across every running
 * container on the host.
 */
export function toLiveGauges(totals: ResourceTotals): ResourceGauge[] {
  const coresBusy = ((totals.cpuPercent / 100) * totals.numCpu).toFixed(1);
  return [
    {
      id: 'container-memory',
      label: 'Container Memory',
      sublabel: `${formatGiB(totals.memUsedBytes)} / ${formatGiB(totals.memTotalBytes)} GB`,
      usedLabel: `${formatGiB(totals.memUsedBytes)} GB`,
      totalLabel: `${formatGiB(totals.memTotalBytes)} GB`,
      valuePercent: totals.memPercent,
      color: colorForPercent(totals.memPercent),
    },
    {
      id: 'container-cpu',
      label: 'Container CPU',
      sublabel: totals.numCpu > 0 ? `${coresBusy} / ${totals.numCpu} cores` : '—',
      usedLabel: totals.numCpu > 0 ? `${coresBusy} cores` : '—',
      totalLabel: totals.numCpu > 0 ? `${totals.numCpu} cores` : '—',
      valuePercent: totals.cpuPercent,
      color: colorForPercent(totals.cpuPercent),
    },
  ];
}

/** What the project holds. */
export function toHomeStats(stats: ProjectHomeStats): HomeStat[] {
  return [
    { id: 'datasets', label: 'datasets', value: String(stats.datasets) },
    { id: 'rows', label: 'rows', value: formatCount(stats.totalRows) },
    { id: 'storage', label: 'stored', value: formatBytes(stats.storageBytes) },
    { id: 'pipelines', label: 'pipelines', value: String(stats.pipelines) },
    { id: 'queries', label: 'saved queries', value: String(stats.savedQueries) },
  ];
}

/** The job-activity chart: runs per day, with the later half of the window
 * compared against the earlier half (comparing single days swings wildly). */
export function toActivityTrend(days: ProjectHomeStats['runsByDay']): ActivityTrend {
  const values = days.map((d) => d.runs);
  const total = values.reduce((sum, v) => sum + v, 0);
  const mid = Math.floor(values.length / 2);
  const earlier = values.slice(0, mid).reduce((sum, v) => sum + v, 0);
  const later = values.slice(mid).reduce((sum, v) => sum + v, 0);
  let changeLabel = '';
  if (earlier > 0) {
    const pct = ((later - earlier) / earlier) * 100;
    changeLabel = `${pct >= 0 ? '▲' : '▼'} ${Math.abs(pct).toFixed(1)}%`;
  }
  return {
    values,
    failed: days.map((d) => d.failed),
    labels: days.map((d) => d.date),
    totalLabel: `${total} ${total === 1 ? 'run' : 'runs'}`,
    changeLabel,
  };
}
