import { Database, HardDrive, Rows3, Workflow } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { StatCard } from '@/shared/design-system/StatCard';
import type { HomeStat } from '../domain/entities';

const STAT_ICON: Record<string, LucideIcon> = {
  datasets: Database,
  rows: Rows3,
  storage: HardDrive,
  pipelines: Workflow,
};

/** What the project holds: datasets, rows, storage, pipelines. */
export function StatsRow({ stats }: { stats: HomeStat[] }) {
  return (
    <div className="grid gap-5" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
      {stats.map((stat) => (
        <StatCard
          key={stat.id}
          label={stat.label}
          value={stat.value}
          icon={STAT_ICON[stat.id]}
        />
      ))}
    </div>
  );
}
