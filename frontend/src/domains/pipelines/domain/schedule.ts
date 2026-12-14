/** Schedules the pipeline editor offers; the control-plane accepts any
 * five-field cron (UTC) as long as it runs at most every five minutes. */
export const SCHEDULE_PRESETS: { label: string; expr: string }[] = [
  { label: 'Not scheduled (run by hand)', expr: '' },
  { label: 'Every hour', expr: '@hourly' },
  { label: 'Every day at 02:00 UTC', expr: '0 2 * * *' },
  { label: 'Every day at 06:00 UTC', expr: '0 6 * * *' },
  { label: 'Every Monday at 06:00 UTC', expr: '0 6 * * 1' },
  { label: 'First of the month at 00:00 UTC', expr: '@monthly' },
];

/** The preset a saved schedule matches, or 'custom'. */
export function presetFor(expr: string): string {
  const trimmed = expr.trim();
  return SCHEDULE_PRESETS.some((p) => p.expr === trimmed) ? trimmed : 'custom';
}

/** "next run in 3 h", for a pipeline's next scheduled run. */
export function nextRunLabel(nextRunAt: string | undefined, now: Date = new Date()): string {
  if (!nextRunAt) return '';
  const ms = new Date(nextRunAt).getTime() - now.getTime();
  if (ms <= 0) return 'starting now';
  const min = Math.floor(ms / 60_000);
  if (min < 1) return 'next run in under a minute';
  if (min < 60) return `next run in ${min} min`;
  const hours = Math.floor(min / 60);
  if (hours < 48) return `next run in ${hours} h`;
  return `next run in ${Math.floor(hours / 24)} days`;
}
