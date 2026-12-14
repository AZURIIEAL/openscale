import { useQuery } from '@tanstack/react-query';
import { useCurrentProject } from '@/shared/project/useCurrentProject';
import { httpJobsGateway } from '@/domains/pipelines/infrastructure/httpJobsGateway';
import { deriveRunStatus, formatRunDuration, formatRunTime } from '@/domains/pipelines/domain/rules';
import type { JobRun } from '@/domains/pipelines/domain/entities';
import { fetchHomeStats } from '../infrastructure/httpHomeStatsGateway';
import { toActivityTrend, toHomeStats } from '../domain/rules';
import type { HomeOverview, PipelineRunSummary } from '../domain/entities';

function toRunSummary(run: JobRun): PipelineRunSummary {
  return {
    id: run.id,
    jobName: run.jobType,
    startedAt: formatRunTime(run.startedAt),
    durationLabel: formatRunDuration(run.startedAt, run.finishedAt, run.state),
    status: deriveRunStatus(run.state),
    rowsProcessed: run.rowsProcessed,
  };
}

/** Home's project overview: headline stats, the job-activity trend and the
 * five latest runs. Resource gauges come separately from useContainerStats. */
export function useHomeOverview() {
  const { slug } = useCurrentProject();
  return useQuery({
    queryKey: ['home', slug, 'overview'],
    enabled: slug !== '',
    queryFn: async (): Promise<HomeOverview> => {
      const [stats, page] = await Promise.all([
        fetchHomeStats(slug),
        httpJobsGateway.fetchRuns(slug, { limit: 5, offset: 0 }).catch(() => ({ runs: [] as JobRun[], hasMore: false })),
      ]);
      return {
        gauges: [],
        stats: toHomeStats(stats),
        activityTrend: toActivityTrend(stats.runsByDay),
        recentRuns: page.runs.map(toRunSummary),
      };
    },
    refetchInterval: 15_000,
  });
}
