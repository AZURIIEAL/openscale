import type { HomeStat } from '../domain/entities';

/** What the project holds, in one strip. */
export function StatsRow({ stats }: { stats: HomeStat[] }) {
  return (
    <dl className="os-panel home-figures">
      {stats.map((stat) => (
        <div key={stat.id} className="flex flex-row-reverse items-baseline justify-end gap-2">
          <dt style={{ color: 'var(--text-muted)' }}>{stat.label}</dt>
          <dd className="os-tabular-nums m-0 text-[20px] font-semibold" style={{ letterSpacing: '-0.015em', color: 'var(--text-heading)' }}>
            {stat.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}
