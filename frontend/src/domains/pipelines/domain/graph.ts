import type { ParamSpec, PipelineParameter, PipelineStep } from './entities';

/** Mirrors the control-plane's step id rule (internal/pipelines). */
const STEP_ID = /^[A-Za-z][A-Za-z0-9_-]{0,39}$/;
/** Mirrors the control-plane's parameter name rule. */
const PARAMETER_NAME = /^[a-z][a-z0-9_]{0,39}$/;
/** {{params.x}} / {{run.x}}, spaces allowed inside the braces. */
const REFERENCE = /\{\{\s*(params|run)\.([A-Za-z0-9_]+)\s*\}\}/g;

export type EdgeResult = { ok: true; steps: PipelineStep[] } | { ok: false; reason: string };

/** What the server does to a step list it reads: a list where no step names
 * dependencies is a chain, and a step without an id gets step<n>. */
export function normalizeSteps(steps: PipelineStep[]): PipelineStep[] {
  const chain = steps.every((s) => s.dependsOn == null);
  const ids = steps.map((s, i) => s.id?.trim() || `step${i + 1}`);
  return steps.map((s, i) => ({
    ...s,
    id: ids[i],
    params: s.params ?? {},
    dependsOn: chain ? (i > 0 ? [ids[i - 1]] : []) : (s.dependsOn ?? []),
  }));
}

/** Whether `to` can be reached from `from` by following dependsOn
 * backwards, i.e. `from` already (indirectly) runs after `to`. */
function runsAfter(steps: PipelineStep[], from: string, to: string): boolean {
  const byId = new Map(steps.map((s) => [s.id, s]));
  const seen = new Set<string>();
  const stack = [from];
  while (stack.length) {
    const id = stack.pop()!;
    if (id === to) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    stack.push(...(byId.get(id)?.dependsOn ?? []));
  }
  return false;
}

/** Makes `to` wait for `from`. */
export function addDependency(steps: PipelineStep[], from: string, to: string): EdgeResult {
  if (from === to) return { ok: false, reason: "A step can't wait for itself." };
  const target = steps.find((s) => s.id === to);
  if (!target) return { ok: false, reason: `There is no step ${to}.` };
  if (target.dependsOn.includes(from)) return { ok: false, reason: `${to} already runs after ${from}.` };
  if (runsAfter(steps, from, to)) return { ok: false, reason: `That would make a loop: ${from} already runs after ${to}.` };
  return { ok: true, steps: steps.map((s) => (s.id === to ? { ...s, dependsOn: [...s.dependsOn, from] } : s)) };
}

export function removeDependency(steps: PipelineStep[], from: string, to: string): PipelineStep[] {
  return steps.map((s) => (s.id === to ? { ...s, dependsOn: s.dependsOn.filter((d) => d !== from) } : s));
}

export function removeStep(steps: PipelineStep[], id: string): PipelineStep[] {
  return steps.filter((s) => s.id !== id).map((s) => ({ ...s, dependsOn: s.dependsOn.filter((d) => d !== id) }));
}

export function renameStep(steps: PipelineStep[], from: string, to: string): PipelineStep[] {
  return steps.map((s) => ({
    ...s,
    id: s.id === from ? to : s.id,
    dependsOn: s.dependsOn.map((d) => (d === from ? to : d)),
  }));
}

/** A free id for a new step of jobType: the type, then type_2, type_3... */
export function newStepId(steps: PipelineStep[], jobType: string): string {
  const taken = new Set(steps.map((s) => s.id));
  const base = STEP_ID.test(jobType) ? jobType : 'step';
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}_${n}`)) return `${base}_${n}`;
}

/** Why `next` can't be the id of the step now called `current`, or null. */
export function stepIdError(steps: PipelineStep[], current: string, next: string): string | null {
  if (!STEP_ID.test(next)) return 'Must start with a letter and use only letters, digits, - and _';
  if (next !== current && steps.some((s) => s.id === next)) return `Another step is called ${next}`;
  return null;
}

/** Canvas grid spacing, in pixels. */
export const CANVAS_COL_WIDTH = 270;
export const CANVAS_ROW_HEIGHT = 112;
/** The smallest a whole graph is drawn when it is fitted to its canvas. */
export const CANVAS_MIN_FIT = 0.7;

const rowCount = (steps: PipelineStep[]) => Math.max(1, ...Object.values(layoutSteps(steps)).map((p) => p.row + 1));

/** The read-only preview's height. It can't be panned, so a tall graph makes
 * it grow until every row fits at the smallest scale. */
export function previewHeight(steps: PipelineStep[]): number {
  return Math.max(canvasHeight(steps, 150, 360), Math.ceil(rowCount(steps) * CANVAS_ROW_HEIGHT * CANVAS_MIN_FIT * 1.15 + 24));
}

/** A canvas height that fits the graph's tallest column. */
export function canvasHeight(steps: PipelineStep[], min = 220, max = 520): number {
  const rows = rowCount(steps);
  return Math.min(max, Math.max(min, rows * CANVAS_ROW_HEIGHT + 60));
}

/** Grid position of each step: its column is one past its latest
 * dependency's; rows fill each column in list order. */
export function layoutSteps(steps: PipelineStep[]): Record<string, { col: number; row: number }> {
  const byId = new Map(steps.map((s) => [s.id, s]));
  const col = new Map<string, number>();
  const depth = (id: string, path: Set<string>): number => {
    const known = col.get(id);
    if (known !== undefined) return known;
    if (path.has(id)) return 0; // a loop the editor would have refused
    path.add(id);
    const deps = (byId.get(id)?.dependsOn ?? []).filter((d) => byId.has(d));
    const c = deps.length ? Math.max(...deps.map((d) => depth(d, path))) + 1 : 0;
    path.delete(id);
    col.set(id, c);
    return c;
  };
  const rows = new Map<number, number>();
  const out: Record<string, { col: number; row: number }> = {};
  for (const s of steps) {
    const c = depth(s.id, new Set());
    const r = rows.get(c) ?? 0;
    rows.set(c, r + 1);
    out[s.id] = { col: c, row: r };
  }
  return out;
}

const hasTemplate = (v: string) => v.includes('{{');

/** Datasets a step reads: its dataset fields, plus names of other steps'
 * outputs mentioned in its SQL. */
function datasetsRead(step: PipelineStep, schema: ParamSpec[], known: Set<string>): string[] {
  const out = new Set<string>();
  for (const spec of schema) {
    const v = step.params[spec.name];
    if (typeof v !== 'string' || v === '') continue;
    if (spec.type === 'dataset') out.add(v);
    if (spec.type === 'text') {
      for (const word of v.toLowerCase().match(/[a-z_][a-z0-9_]*/g) ?? []) if (known.has(word)) out.add(word);
    }
  }
  return [...out];
}

/** Datasets a step writes: its dataset_name fields. */
function datasetsWritten(step: PipelineStep, schema: ParamSpec[]): string[] {
  return schema
    .filter((spec) => spec.type === 'dataset_name')
    .map((spec) => step.params[spec.name])
    .filter((v): v is string => typeof v === 'string' && v !== '' && !hasTemplate(v));
}

export interface SuggestedEdge {
  from: string;
  to: string;
  /** The dataset `from` writes and `to` reads. */
  dataset: string;
}

/** Dependencies the data implies but the graph lacks: a step that reads a
 * dataset another step of the pipeline writes should run after it. */
export function suggestedEdges(steps: PipelineStep[], schemaOf: (jobType: string) => ParamSpec[]): SuggestedEdge[] {
  const writer = new Map<string, string>();
  for (const s of steps) for (const d of datasetsWritten(s, schemaOf(s.jobType))) writer.set(d, s.id);
  const known = new Set(writer.keys());
  const out: SuggestedEdge[] = [];
  for (const s of steps) {
    for (const d of datasetsRead(s, schemaOf(s.jobType), known)) {
      const from = writer.get(d);
      if (!from || from === s.id || runsAfter(steps, s.id, from) || runsAfter(steps, from, s.id)) continue;
      if (out.some((e) => e.from === from && e.to === s.id)) continue;
      out.push({ from, to: s.id, dataset: d });
    }
  }
  return out;
}

/** Datasets other steps of this pipeline write: a step may read them even
 * though they don't exist yet. */
export function pipelineOutputs(steps: PipelineStep[], schemaOf: (jobType: string) => ParamSpec[], except?: string): string[] {
  return steps.filter((s) => s.id !== except).flatMap((s) => datasetsWritten(s, schemaOf(s.jobType)));
}

/** Problems with the parameter list, by index. */
export function parameterErrors(params: PipelineParameter[]): Record<number, string> {
  const errors: Record<number, string> = {};
  const seen = new Set<string>();
  params.forEach((p, i) => {
    if (!PARAMETER_NAME.test(p.name)) errors[i] = 'Lowercase letters, digits and _; start with a letter';
    else if (seen.has(p.name)) errors[i] = `Another parameter is called ${p.name}`;
    seen.add(p.name);
  });
  return errors;
}

function strings(v: unknown): string[] {
  if (typeof v === 'string') return [v];
  if (Array.isArray(v)) return v.flatMap(strings);
  if (v && typeof v === 'object') return Object.values(v).flatMap(strings);
  return [];
}

/** {{params.x}} names in step params with no such parameter (the server
 * refuses them on save). */
export function undeclaredReferences(steps: PipelineStep[], params: PipelineParameter[]): string[] {
  const declared = new Set(params.map((p) => p.name));
  const out = new Set<string>();
  for (const s of steps) {
    for (const text of strings(s.params)) {
      for (const m of text.matchAll(REFERENCE)) if (m[1] === 'params' && !declared.has(m[2])) out.add(m[2]);
    }
  }
  return [...out];
}
