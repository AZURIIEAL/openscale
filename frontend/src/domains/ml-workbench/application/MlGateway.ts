import type { MlRun } from '../domain/entities';

/** Port: the project's training runs. */
export interface MlGateway {
  listRuns(projectSlug: string): Promise<MlRun[]>;
}
