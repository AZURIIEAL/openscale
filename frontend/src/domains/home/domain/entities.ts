import type { JobState } from '@/domains/pipelines/domain/entities';

export type GaugeColor = 'accent' | 'good' | 'warn' | 'crit';

export interface ResourceGauge {
  id: string;
  label: string;
  sublabel: string;
  /** The used/total split of `sublabel` (e.g. "3.4 GB" / "15.5 GB") -- kept
   * apart from the combined string so the Connections chart-style picker's
   * meter treatments (capsule, ledger, ...) can show each half on its own,
   * without re-parsing `sublabel`'s "X / Y unit" text. */
  usedLabel: string;
  totalLabel: string;
  valuePercent: number;
  color: GaugeColor;
}

export interface HomeStat {
  id: string;
  label: string;
  value: string;
}

export interface PipelineRunSummary {
  id: string;
  jobName: string;
  startedAt: string;
  durationLabel: string;
  state: JobState;
  rowsProcessed?: number;
}

/** Job runs per day over the trend window, oldest first. */
export interface ActivityTrend {
  values: number[];
  failed: number[];
  labels: string[];
  totalLabel: string;
  /** "▲ 12.5%" / "▼ 3.0%", or '' when there is nothing to compare with. */
  changeLabel: string;
}

/** Wire shape of GET /api/projects/{p}/home/stats (control-plane
 * internal/db.HomeStats). */
export interface ProjectHomeStats {
  datasets: number;
  totalRows: number;
  storageBytes: number;
  pipelines: number;
  savedQueries: number;
  runsByDay: { date: string; runs: number; failed: number }[];
  lastRunAt: string | null;
}

export interface HomeOverview {
  gauges: ResourceGauge[];
  activityTrend: ActivityTrend;
  stats: HomeStat[];
  recentRuns: PipelineRunSummary[];
  projectDatasets: number;
}

export interface ContainerResourceStat {
  id: string;
  name: string;
  image: string;
  cpuPercent: number;
  memUsageBytes: number;
  memLimitBytes: number;
  memPercent: number;
}

export interface ResourceTotals {
  /** Host-wide: 100 == every online core fully busy across all containers. */
  cpuPercent: number;
  memUsedBytes: number;
  memTotalBytes: number;
  memPercent: number;
  numCpu: number;
}

export interface ContainerStatsSnapshot {
  containers: ContainerResourceStat[];
  totals: ResourceTotals;
}
