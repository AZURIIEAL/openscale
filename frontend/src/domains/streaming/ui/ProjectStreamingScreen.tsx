import { useState } from 'react';
import { apiErrorMessage } from '@/shared/auth/rules';
import { Empty, Loading, Notice } from '@/shared/design-system/Notice';
import { Panel } from '@/shared/design-system/Panel';
import { PanelHeader } from '@/shared/design-system/PanelHeader';
import { StatusPill, type PillTone } from '@/shared/design-system/StatusPill';
import { useCurrentProject } from '@/shared/project/useCurrentProject';
import { Button } from '@/shared/design-system/Button';
import { formatCount } from '@/domains/dashboards/domain/rules';
import { TrendChart } from '@/domains/dashboards/ui/charts/TrendChart';
import { useJobCatalog } from '@/domains/pipelines/application/useJobCatalog';
import { useJobRunEvents } from '@/domains/pipelines/application/useJobRunEvents';
import { useTriggerJob } from '@/domains/pipelines/application/useTriggerJob';
import { RunJobForm } from '@/domains/pipelines/ui/RunJobForm';
import { useJobControl } from '../application/useJobControl';
import { useCurrentStream } from '../application/useCurrentStream';
import { useProjectTopics, useTopicTail } from '../application/useProjectStream';
import type { ConnectionStatus } from '@/shared/api/liveSocket';
import { datasetTopic, feedColumns, formatWindowTickLabel } from '../domain/rules';

const TAIL: Record<ConnectionStatus, { tone: PillTone; label: string }> = {
  connecting: { tone: 'warn', label: 'Connecting' },
  live: { tone: 'good', label: 'Live' },
  disconnected: { tone: 'crit', label: 'Disconnected' },
};

/**
 * Streaming for any project: the stream_dataset job sends a dataset's rows
 * to the topic `{project}.{dataset}`, and this screen tails whichever of the
 * project's topics is selected, live over WebSocket.
 */
export function ProjectStreamingScreen() {
  const { slug, can } = useCurrentProject();
  const canWrite = can('write');
  const topics = useProjectTopics();
  const catalog = useJobCatalog();
  const trigger = useTriggerJob();
  const control = useJobControl();
  const [picked, setPicked] = useState<string>();
  const { stream, paused, setPaused, start } = useCurrentStream();
  const { state } = useJobRunEvents(stream?.id ?? null);
  // Until the live connection answers, the run list's word is taken for it.
  const running = stream !== undefined && (state === null || state === 'queued' || state === 'running');

  const topicList = topics.data?.topics ?? [];
  const topic = picked ?? (running ? datasetTopic(slug, String(stream.params.dataset)) : topicList[0]?.name);
  const tail = useTopicTail(topic);
  const schema = catalog.data?.find((j) => j.type === 'stream_dataset')?.paramsSchema;
  const columns = feedColumns(tail.messages.map((m) => m.value));

  const error = trigger.error ?? control.error;

  return (
    <div className="flex flex-col gap-5">
      <Panel className="flex flex-col gap-4 p-5">
        <PanelHeader
          title="Stream a dataset"
          intro={
            <>
              Sends a dataset’s rows, one JSON message each, to the Kafka topic <code>{slug}.&lt;dataset&gt;</code> at a set rate.
            </>
          }
        >
          {running && canWrite && (
            <>
              <StatusPill status={paused ? 'idle' : 'live'}>{paused ? 'Paused' : 'Streaming'}</StatusPill>
              <Button
                disabled={control.isPending}
                onClick={() => control.mutate({ jobId: stream.id, action: paused ? 'resume' : 'pause' }, { onSuccess: () => setPaused(!paused) })}
              >
                {paused ? 'Resume' : 'Pause'}
              </Button>
              <Button danger disabled={control.isPending} onClick={() => control.mutate({ jobId: stream.id, action: 'cancel' })}>
                Stop
              </Button>
            </>
          )}
        </PanelHeader>
        {schema && !running && canWrite && (
          <RunJobForm
            schema={schema}
            pending={trigger.isPending}
            submitLabel="Start stream"
            onSubmit={(params) =>
              trigger.mutate(
                { jobType: 'stream_dataset', params },
                {
                  onSuccess: (run) => {
                    start(run);
                    setPicked(datasetTopic(slug, String(params.dataset)));
                  },
                },
              )
            }
          />
        )}
        {!canWrite && (
          <p className="m-0" style={{ color: 'var(--text-muted)' }}>
            An editor can start a stream. You can watch any topic below.
          </p>
        )}
        {error && <Notice>{apiErrorMessage(error)}</Notice>}
      </Panel>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <Panel className="flex min-w-0 flex-col gap-3 p-5">
          <PanelHeader title="Topics" />
          {topics.isLoading ? (
            <Loading>Loading topics</Loading>
          ) : topics.isError ? (
            <Notice>Couldn’t load the topics. {apiErrorMessage(topics.error)}</Notice>
          ) : topics.data && !topics.data.brokerReachable ? (
            <Notice>Kafka isn’t responding. Check the openscale-kafka container.</Notice>
          ) : topicList.length === 0 ? (
            <Empty title="No topics yet">Stream a dataset to create one.</Empty>
          ) : (
            <ul className="os-list -mx-2.5" style={{ width: 'auto' }}>
              {topicList.map((t) => (
                <li key={t.name}>
                  <button type="button" className="os-list-item" onClick={() => setPicked(t.name)} aria-current={t.name === topic}>
                    <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                      <span className="font-semibold [overflow-wrap:anywhere]">{t.name}</span>
                      <span className="os-tabular-nums text-[12px]" style={{ color: 'var(--text-muted)' }}>
                        {t.messageCount.toLocaleString()} messages
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        <Panel className="flex min-w-0 flex-col gap-3 p-5">
          <PanelHeader title="Messages per second">{topic && <StatusPill status={TAIL[tail.status].tone}>{TAIL[tail.status].label}</StatusPill>}</PanelHeader>
          {tail.windows.length > 1 ? (
            <TrendChart
              points={tail.windows.map((w) => ({ label: formatWindowTickLabel(w.at), value: w.messagesPerSecond }))}
              name="Messages per second"
              height={150}
              format={(v, step) => `${formatCount(v, step)}/s`}
            />
          ) : (
            <p className="m-0" style={{ color: 'var(--text-muted)' }}>
              {topic ? 'The chart starts after a few seconds of messages.' : 'Pick a topic to watch.'}
            </p>
          )}
        </Panel>
      </div>

      <Panel className="flex min-w-0 flex-col gap-3 p-5">
        <PanelHeader title="Live messages" intro={topic && `The newest messages on ${topic}.`} />
        {tail.messages.length === 0 ? (
          <p className="m-0" style={{ color: 'var(--text-muted)' }}>
            {topic ? 'Waiting for new messages on this topic.' : 'Pick a topic to watch.'}
          </p>
        ) : (
          <div className="os-table-frame">
            <table className="os-table os-table-compact">
              <thead>
                <tr>
                  <th className="os-num">offset</th>
                  {columns.length > 0 ? columns.map((c) => <th key={c}>{c}</th>) : <th>value</th>}
                </tr>
              </thead>
              <tbody>
                {tail.messages.map((m) => (
                  <tr key={m.offset}>
                    <td className="os-num" style={{ color: 'var(--text-muted)' }}>
                      {m.offset}
                    </td>
                    {columns.length > 0 ? (
                      columns.map((c) => {
                        const text = cell((m.value as Record<string, unknown> | null)?.[c]);
                        return (
                          <td key={c} className="max-w-[16rem] truncate" title={text}>
                            {text}
                          </td>
                        );
                      })
                    ) : (
                      <td>{cell(m.value)}</td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}

function cell(v: unknown): string {
  if (v === null || v === undefined) return '—';
  return typeof v === 'object' ? JSON.stringify(v) : String(v);
}
