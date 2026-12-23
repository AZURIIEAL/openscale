import type { Suggestion } from './entities';

/** What a suggestion changes, in a few words. */
export function kindLabel(s: Pick<Suggestion, 'kind' | 'target'>): string {
  switch (s.kind) {
    case 'saved_query':
      return `Saved query “${s.target}”`;
    case 'dataset_rules':
      return `Quality rules of “${s.target}”`;
    case 'pipeline':
      return `Pipeline “${s.target}”`;
  }
}

interface RuleLike {
  id?: string;
  tier?: string;
  when?: string;
  note?: string;
}
interface StepLike {
  id?: string;
  dependsOn?: string[];
  jobType?: string;
  params?: Record<string, unknown>;
}

/** The proposed change as text a reviewer can read. */
export function changePreview(s: Pick<Suggestion, 'kind' | 'change'>): string {
  const c = s.change;
  switch (s.kind) {
    case 'saved_query': {
      const chart = c.chart as { type?: string; x?: string; y?: string } | undefined;
      const sql = String(c.sql ?? '');
      if (!chart) return sql;
      const of = chart.type === 'number' ? `${chart.y}` : `${chart.y} by ${chart.x}`;
      return `${sql}\n\n-- chart: ${chart.type} of ${of}`;
    }
    case 'dataset_rules': {
      const rules = (c.rules as RuleLike[] | undefined) ?? [];
      if (rules.length === 0) return '(no rules: removes all of them)';
      return rules.map((r) => `${r.tier}  ${r.id}: ${r.when}${r.note ? `  -- ${r.note}` : ''}`).join('\n');
    }
    case 'pipeline': {
      const lines: string[] = [];
      if (c.description) lines.push(String(c.description));
      if (c.schedule) lines.push(`schedule: ${c.schedule}`);
      ((c.parameters as { name: string; default: string }[] | undefined) ?? []).forEach((p) => lines.push(`parameter ${p.name} = ${p.default}`));
      ((c.steps as StepLike[] | undefined) ?? []).forEach((step, i) => {
        const params = step.params && Object.keys(step.params).length > 0 ? ` ${JSON.stringify(step.params)}` : '';
        const after = step.dependsOn?.length ? `, after ${step.dependsOn.join(' and ')}` : '';
        lines.push(`${i + 1}. ${step.id ? `${step.id}: ` : ''}${step.jobType}${after}${params}`);
      });
      return lines.join('\n');
    }
  }
}

type Named = { name: string };

/** What the project has now, as far as a suggestion could replace it. */
export interface ProjectNow {
  datasets: (Named & { rules: unknown[] })[];
  pipelines: Named[];
  queries: Named[];
}

/** What applying a suggestion would overwrite, if anything: every kind
 * replaces the whole thing of that name, it doesn't add to it. */
export function replaces(s: Pick<Suggestion, 'kind' | 'target' | 'change'>, now: ProjectNow): { summary: string; current: string } | undefined {
  const lists = { dataset_rules: now.datasets, pipeline: now.pipelines, saved_query: now.queries };
  const existing = (lists[s.kind] as Named[]).find((x) => x.name === s.target);
  if (!existing) return undefined;
  const current = changePreview({ kind: s.kind, change: { ...existing } });
  if (s.kind !== 'dataset_rules') return { summary: `Applying this replaces the ${s.kind === 'pipeline' ? 'pipeline' : 'saved query'} “${s.target}”.`, current };
  const count = (existing as ProjectNow['datasets'][number]).rules.length;
  if (count === 0) return undefined;
  return { summary: `Applying this replaces the ${count === 1 ? 'rule' : `${count} rules`} “${s.target}” has now.`, current };
}

/** Editors and up may dismiss any pending suggestion; anyone their own. */
export function canDismiss(s: Pick<Suggestion, 'status' | 'proposedBy'>, userId: string, canWrite: boolean): boolean {
  return s.status === 'pending' && (canWrite || s.proposedBy.id === userId);
}
