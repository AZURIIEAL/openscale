import type { QueryError, QueryResult } from '@/domains/sql-editor/domain/entities';
import type { ColumnTypes, CreateFromUrlInput, Dataset, DatasetProfile, QualityRule, RulesTestResult, UploadInput } from '../domain/entities';
import type { JobRun } from '@/domains/pipelines/domain/entities';

export interface CreateDatasetResponse {
  dataset: Dataset;
  run: JobRun;
}

/** Port for a project's datasets. Every method takes the project slug. */
export interface DatasetsGateway {
  list(projectSlug: string): Promise<Dataset[]>;
  get(projectSlug: string, name: string): Promise<Dataset>;
  upload(projectSlug: string, input: UploadInput): Promise<CreateDatasetResponse>;
  addFile(projectSlug: string, name: string, input: UploadInput): Promise<CreateDatasetResponse>;
  createFromUrl(projectSlug: string, input: CreateFromUrlInput): Promise<CreateDatasetResponse>;
  remove(projectSlug: string, name: string): Promise<void>;
  preview(projectSlug: string, name: string, limit?: number): Promise<QueryResult | QueryError>;
  profile(projectSlug: string, name: string): Promise<DatasetProfile>;
  /** Replaces the dataset's rules; the server refuses a rule that doesn't run. */
  saveRules(projectSlug: string, name: string, rules: QualityRule[]): Promise<Dataset>;
  /** Replaces the chosen column types and reads the raw files again. */
  saveColumnTypes(projectSlug: string, name: string, types: ColumnTypes): Promise<CreateDatasetResponse>;
  /** Counts what the rules would do over the whole dataset; writes nothing. */
  testRules(projectSlug: string, name: string, rules: QualityRule[]): Promise<RulesTestResult>;
}
