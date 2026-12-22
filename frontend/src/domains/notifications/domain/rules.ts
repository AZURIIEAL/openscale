import { projectPath } from '@/shared/project/rules';
import type { NotificationItem } from '@/shared/layout/NotificationsMenu';
import type { JobRun } from '@/domains/pipelines/domain/entities';
import type { Suggestion } from '@/domains/suggestions/domain/entities';

const DAY_MS = 24 * 60 * 60 * 1000;

/** What in a project wants a person: runs that failed in the last day and
 * suggestions nobody has decided on, newest first. */
export function toNotifications(
  slug: string,
  runs: JobRun[],
  suggestions: Suggestion[],
  jobLabel: (jobType: string) => string,
  now: Date,
): NotificationItem[] {
  const failures = runs
    .filter((r) => r.state === 'failed')
    .map((r): NotificationItem => ({
      id: `run:${r.id}`,
      kind: 'failure',
      title: `${jobLabel(r.jobType)} failed`,
      detail: r.error?.trim().split('\n')[0] || 'No reason was reported. Open the log.',
      at: r.finishedAt ?? r.submittedAt,
      path: projectPath(slug, 'pipelines'),
      navState: { selectedRunId: r.id },
    }))
    .filter((n) => now.getTime() - Date.parse(n.at) < DAY_MS);
  const pending = suggestions
    .filter((s) => s.status === 'pending')
    .map((s): NotificationItem => ({
      id: `suggestion:${s.id}`,
      kind: 'suggestion',
      title: s.title,
      detail: `Suggested by ${s.proposedBy.name || s.proposedBy.email}`,
      at: s.createdAt,
      path: projectPath(slug, 'suggestions'),
    }));
  return [...failures, ...pending].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
}

/** Whether anything arrived since the menu was last opened. */
export function hasUnseen(items: NotificationItem[], seenAt: string | undefined): boolean {
  return items.some((n) => !seenAt || Date.parse(n.at) > Date.parse(seenAt));
}
