/** One training run in the project, as the control-plane reads it from
 * the tracking store (GET /api/projects/{p}/ml/runs). Metrics are each
 * one's latest value; params are what the run was trained with. */
export interface MlRun {
  id: string;
  name: string;
  /** MLflow's run status: RUNNING, FINISHED, FAILED, KILLED, SCHEDULED. */
  status: string;
  startedAt?: string;
  endedAt?: string;
  metrics: Record<string, number>;
  params: Record<string, string>;
  /** The model the run logged, when it logged one. */
  modelId?: string;
}
