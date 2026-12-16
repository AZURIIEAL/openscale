import type { Pipeline, PipelineParameter, PipelineRun, PipelineStep } from '../domain/entities';

export interface PipelineInput {
  name: string;
  description: string;
  steps: PipelineStep[];
  parameters: PipelineParameter[];
  /** Cron expression; '' for none. */
  schedule: string;
}

/** Port: a project's saved pipelines and their runs. */
export interface PipelinesGateway {
  list(projectSlug: string): Promise<Pipeline[]>;
  create(projectSlug: string, input: PipelineInput): Promise<Pipeline>;
  update(projectSlug: string, input: PipelineInput): Promise<Pipeline>;
  remove(projectSlug: string, name: string): Promise<void>;
  /** `params` set the pipeline's parameters for this run; the rest keep their defaults. */
  run(projectSlug: string, name: string, params?: Record<string, string>): Promise<PipelineRun>;
  listRuns(projectSlug: string): Promise<PipelineRun[]>;
  cancelRun(projectSlug: string, id: string): Promise<PipelineRun>;
}
