export type JobState = 'queued' | 'running' | 'succeeded' | 'partial' | 'failed' | 'cancelled';

export interface JobRun {
  id: string;
  projectId: string;
  jobType: string;
  params: Record<string, unknown>;
  state: JobState;
  submittedAt: string;
  startedAt?: string;
  finishedAt?: string;
  error?: string;
  /** Not every job type can report this cheaply -- absent means "not
   * reported", not "zero". */
  rowsProcessed?: number;
}

/** Field kinds a job's params schema may use -- mirrors PARAM_TYPES in
 * worker/registry.py. `text` is multi-line (SQL); `dataset` picks an
 * existing dataset in the project and `dataset_name` names a new one;
 * `column`/`columns` pick from the columns of the dataset field named by
 * `of`. */
export type ParamType =
  | 'string'
  | 'text'
  | 'number'
  | 'integer'
  | 'boolean'
  | 'enum'
  | 'date'
  | 'month'
  | 'dataset'
  | 'dataset_name'
  | 'column'
  | 'columns';

/** One field of a job's params schema, as the worker publishes it
 * (worker/registry.py's Param; control-plane jobs.ParamSpec). `min`/`max`
 * are numbers for number/integer fields and ISO strings for date/month
 * fields; `gte` names an earlier field this one must not be before; `of`
 * names the dataset field a column/columns field picks from. */
export interface ParamSpec {
  name: string;
  type: ParamType;
  label: string;
  description?: string;
  required?: boolean;
  default?: unknown;
  options?: string[];
  min?: number | string;
  max?: number | string;
  gte?: string;
  of?: string;
  /** How to edit the value: 'python' (a code editor) or 'notebook' (a
   * picker of the project's notebooks). */
  format?: string;
}

/** One job type from GET /api/jobs/catalog. The worker publishes the
 * catalog from its @job registry, so adding a job type needs no change
 * here. */
export interface JobDefinition {
  type: string;
  label: string;
  description: string;
  /** Optional badge next to the label (Bronze, Silver, ... Model). */
  stage?: string;
  /** False for jobs another screen queues (stream_dataset, dataset jobs);
   * they stay out of the Pipelines run list. */
  listed: boolean;
  /** A project feature flag the job needs; the control-plane refuses it in
   * projects without the flag. */
  requiresFeature?: string;
  /** Only instance admins may save a pipeline with this step (code steps:
   * they run with whatever the notebook server can reach). */
  adminOnly?: boolean;
  /** Runs only as a pipeline step, not from the catalog's run list. */
  pipelineOnly?: boolean;
  paramsSchema: ParamSpec[];
}

/** Raw form state: every field is edited as a string (checkboxes as
 * 'true'/'false'), except `columns` fields, which hold the picked names;
 * paramsFromValues() turns it into the typed body the run endpoint
 * validates. */
export type ParamValues = Record<string, string | string[]>;

/** One job of a pipeline, queued with `params` once every step named in
 * `dependsOn` has succeeded. `id` names the step within its pipeline. */
export interface PipelineStep {
  id: string;
  jobType: string;
  params: Record<string, unknown>;
  dependsOn: string[];
}

/** A value a pipeline takes per run, used in step params as
 * {{params.<name>}}; scheduled runs use the default. */
export interface PipelineParameter {
  name: string;
  default: string;
  description?: string;
}

/** A saved graph of jobs (control-plane pipelines.Pipeline). */
export interface Pipeline {
  id: string;
  projectId: string;
  name: string;
  description: string;
  steps: PipelineStep[];
  parameters: PipelineParameter[];
  /** Cron expression (UTC); absent when the pipeline only runs by hand. */
  schedule?: string;
  /** The schedule in words, e.g. "every day at 02:00 UTC". */
  scheduleText?: string;
  nextRunAt?: string;
  createdAt: string;
  updatedAt: string;
}

export type PipelineRunState = 'running' | 'succeeded' | 'failed' | 'cancelled';

/** The job run queued for one step of a pipeline run. */
export interface PipelineStepJob {
  stepIndex: number;
  runId: string;
  status: JobState;
}

/** One execution of a pipeline; the control-plane's orchestrator queues each
 * step once the steps it depends on succeed. `steps` are the steps it
 * started with (parameters filled in), so editing the pipeline doesn't
 * change it; `params` are the values it used. `currentStep` counts the
 * steps done. */
export interface PipelineRun {
  id: string;
  projectId: string;
  pipelineId?: string;
  pipelineName: string;
  steps: PipelineStep[];
  params?: Record<string, string>;
  status: PipelineRunState;
  currentStep: number;
  error?: string;
  submittedAt: string;
  finishedAt?: string;
  jobs: PipelineStepJob[];
}
