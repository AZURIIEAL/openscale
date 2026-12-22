import type { Status } from '@/shared/types/status';
import type { JobDefinition, JobState, ParamSpec, ParamValues, PipelineRun, PipelineStep } from './entities';

/**
 * Frontend mirror of the Go control-plane's jobs.DisplayStatus -- maps a
 * run's 4-value state down to the shared good/warn/crit signal StatusPill
 * and Led already know how to render.
 */
export function deriveRunStatus(state: JobState): Status {
  switch (state) {
    case 'succeeded':
      return 'good';
    case 'failed':
      return 'crit';
    default: // queued | running | partial
      return 'warn';
  }
}

/** How a run's pill looks. Unlike deriveRunStatus, running is not a warning. */
export function runTone(state: JobState): Status | 'live' | 'idle' {
  switch (state) {
    case 'running':
    case 'queued':
      return 'live';
    case 'cancelled':
      return 'idle';
    default:
      return deriveRunStatus(state);
  }
}

export function stateLabel(state: JobState): string {
  switch (state) {
    case 'succeeded':
      return 'Succeeded';
    case 'partial':
      return 'Partial';
    case 'failed':
      return 'Failed';
    case 'running':
      return 'Running';
    case 'queued':
      return 'Queued';
    case 'cancelled':
      return 'Cancelled';
  }
}

/** Shared by JobRunsTable (Pipelines) and RecentRunsTable (Home). */
export function formatRunTime(iso?: string): string {
  return iso ? new Date(iso).toLocaleTimeString() : '—';
}

export function formatRunRows(rowsProcessed?: number): string {
  return rowsProcessed === undefined ? '—' : rowsProcessed.toLocaleString();
}

/** e.g. "12s (running)" while in progress, "3m 4s" once finished. */
export function formatRunDuration(
  startedAt: string | undefined,
  finishedAt: string | undefined,
  state: JobState,
): string {
  if (!startedAt) return state === 'queued' ? '(queued)' : '—';
  const endMs = finishedAt ? new Date(finishedAt).getTime() : Date.now();
  const seconds = Math.max(0, Math.round((endMs - new Date(startedAt).getTime()) / 1000));
  const label = seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
  return finishedAt ? label : `${label} (running)`;
}

/** The jobs a project's run list shows, in catalog order (the API already
 * sorts by each job's declared order): listed ones whose required feature,
 * if any, the project has. */
export function listedJobs(catalog: JobDefinition[], hasFeature: (feature: string) => boolean = () => true): JobDefinition[] {
  return stepJobs(catalog, hasFeature).filter((job) => !job.pipelineOnly);
}

/** The jobs a pipeline step can be: the listed ones, including those that
 * only run in pipelines (code steps). */
export function stepJobs(catalog: JobDefinition[], hasFeature: (feature: string) => boolean = () => true): JobDefinition[] {
  return catalog.filter((job) => job.listed && (!job.requiresFeature || hasFeature(job.requiresFeature)));
}

/** The ids of steps whose job only an instance admin may save. */
export function codeStepsFor(steps: PipelineStep[], catalog: JobDefinition[]): string[] {
  const adminOnly = new Set(catalog.filter((j) => j.adminOnly).map((j) => j.type));
  return steps.filter((s) => adminOnly.has(s.jobType)).map((s) => s.id);
}

/** A form's starting values: each field's default, as the string the
 * input edits (a list for `columns` fields). */
export function initialParamValues(schema: ParamSpec[]): ParamValues {
  const values: ParamValues = {};
  for (const p of schema) {
    if (p.type === 'columns') values[p.name] = Array.isArray(p.default) ? p.default.map(String) : [];
    else if (p.default !== undefined && p.default !== null) values[p.name] = String(p.default);
    else if (p.type === 'boolean') values[p.name] = 'false';
  }
  return values;
}

function rawValue(values: ParamValues, name: string): string {
  const v = values[name];
  return typeof v === 'string' ? v.trim() : '';
}

function listValue(values: ParamValues, name: string): string[] {
  const v = values[name];
  return Array.isArray(v) ? v : [];
}

/** The typed body POST .../jobs/{type}/run validates: numbers as numbers,
 * booleans as booleans, column picks as lists, empty optional fields left
 * out. */
export function paramsFromValues(schema: ParamSpec[], values: ParamValues): Record<string, unknown> {
  const params: Record<string, unknown> = {};
  for (const p of schema) {
    if (p.type === 'columns') {
      const list = listValue(values, p.name);
      if (list.length > 0) params[p.name] = list;
      continue;
    }
    // SQL keeps its own whitespace; everything else is trimmed.
    const raw = p.type === 'text' ? (typeof values[p.name] === 'string' ? (values[p.name] as string) : '') : rawValue(values, p.name);
    if (p.type === 'boolean') {
      if (raw !== '') params[p.name] = raw === 'true';
    } else if (raw.trim() === '') {
      continue;
    } else if (p.type === 'number' || p.type === 'integer') {
      params[p.name] = Number(raw);
    } else {
      params[p.name] = raw;
    }
  }
  return params;
}

const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE_PATTERN = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
/** Mirrors control-plane datasets.ValidateName. */
const DATASET_NAME_PATTERN = /^[a-z][a-z0-9_]{0,62}$/;

/** The first problem with each field, mirroring the control-plane's
 * jobs.ValidateParams so the form explains itself instead of surfacing a
 * 400. An empty object means the values can be submitted. */
export function paramErrors(schema: ParamSpec[], values: ParamValues, opts: { templates?: boolean } = {}): Record<string, string> {
  const errors: Record<string, string> = {};
  const labels = new Map(schema.map((p) => [p.name, p.label]));

  for (const p of schema) {
    if (p.type === 'columns') {
      if (p.required && listValue(values, p.name).length === 0) errors[p.name] = 'Pick at least one';
      continue;
    }
    const raw = rawValue(values, p.name);
    if (raw === '') {
      if (p.required) errors[p.name] = 'Required';
      continue;
    }
    // In a pipeline step, {{params.x}} / {{run.date}} are filled in when the
    // run starts; the server checks the step with the defaults on save.
    if (opts.templates && raw.includes('{{')) continue;
    if (p.type === 'number' || p.type === 'integer') {
      const n = Number(raw);
      if (!Number.isFinite(n)) errors[p.name] = 'Must be a number';
      else if (p.type === 'integer' && !Number.isInteger(n)) errors[p.name] = 'Must be a whole number';
      else if (typeof p.min === 'number' && n < p.min) errors[p.name] = `Must be at least ${p.min}`;
      else if (typeof p.max === 'number' && n > p.max) errors[p.name] = `Must be at most ${p.max}`;
    } else if (p.type === 'date' || p.type === 'month') {
      const pattern = p.type === 'month' ? MONTH_PATTERN : DATE_PATTERN;
      if (!pattern.test(raw)) errors[p.name] = p.type === 'month' ? 'Use YYYY-MM' : 'Use YYYY-MM-DD';
      else if (typeof p.min === 'string' && raw < p.min) errors[p.name] = `Must be ${p.min} or later`;
      else if (typeof p.max === 'string' && raw > p.max) errors[p.name] = `Must be ${p.max} or earlier`;
    } else if (p.type === 'enum' && !(p.options ?? []).includes(raw)) {
      errors[p.name] = 'Pick one of the options';
    } else if ((p.type === 'dataset_name' || p.type === 'dataset') && !DATASET_NAME_PATTERN.test(raw)) {
      errors[p.name] = 'Lowercase letters, digits and _; start with a letter';
    }
  }

  // Ordering pairs (an end on or after its start), once both sides are valid.
  for (const p of schema) {
    if (!p.gte || errors[p.name] || errors[p.gte]) continue;
    const a = rawValue(values, p.name);
    const b = rawValue(values, p.gte);
    if (a === '' || b === '') continue;
    const before = p.type === 'number' || p.type === 'integer' ? Number(a) < Number(b) : a < b;
    if (before) errors[p.name] = `Must be on or after ${labels.get(p.gte) ?? p.gte}`;
  }
  return errors;
}

/** The form values that reproduce saved params (the inverse of
 * paramsFromValues): an edit form opens on what was saved, not the defaults. */
export function valuesFromParams(schema: ParamSpec[], params: Record<string, unknown>): ParamValues {
  const values = initialParamValues(schema);
  for (const p of schema) {
    const v = params[p.name];
    if (v === undefined || v === null) continue;
    values[p.name] = p.type === 'columns' ? (Array.isArray(v) ? v.map(String) : []) : String(v);
  }
  return values;
}

/** One line for a step's params, e.g. "start 2025-01 · end 2025-03". */
export function describeParams(params: Record<string, unknown>): string {
  const parts = Object.entries(params).map(([k, v]) => `${k} ${Array.isArray(v) ? v.join(', ') : String(v)}`);
  return parts.length ? parts.join(' · ') : 'no params';
}

/** Where step i of a pipeline run stands: its job's state once queued;
 * before that `pending` while the run goes on, `skipped` once it ended. */
export function pipelineStepState(run: PipelineRun, i: number): JobState | 'pending' | 'skipped' {
  const job = run.jobs.find((j) => j.stepIndex === i);
  if (job) return job.status;
  return run.status === 'running' ? 'pending' : 'skipped';
}
