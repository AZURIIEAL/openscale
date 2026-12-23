import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Badge } from '@/shared/design-system/Badge';
import { Loading, Notice } from '@/shared/design-system/Notice';
import { Panel } from '@/shared/design-system/Panel';
import { PanelHeader } from '@/shared/design-system/PanelHeader';
import { StatusPill } from '@/shared/design-system/StatusPill';
import { RunButton } from '@/shared/design-system/RunButton';
import { Button } from '@/shared/design-system/Button';
import { useCurrentProject, useCanWrite } from '@/shared/project/useCurrentProject';
import { useSession } from '@/shared/auth/useAuth';
import { apiErrorMessage } from '@/shared/auth/rules';
import { useDatasets } from '@/domains/datasets/application/useDatasets';
import { usePipelines } from '@/domains/pipelines/application/usePipelines';
import { useSavedQueries } from '@/domains/sql-editor/application/useSavedQueries';
import { useDecideSuggestion, useSuggestions } from '../application/useSuggestions';
import { canDismiss, changePreview, kindLabel, replaces } from '../domain/rules';
import type { Suggestion } from '../domain/entities';

/** Suggestions: changes proposed for this project (mostly by AI assistants
 * acting as someone), waiting for a person to apply or dismiss them. */
export function SuggestionsScreen() {
  const { slug } = useCurrentProject();
  const { data, isLoading, error } = useSuggestions(slug);
  const pending = (data ?? []).filter((s) => s.status === 'pending');
  const decided = (data ?? []).filter((s) => s.status !== 'pending');

  if (isLoading) return <Loading>Loading suggestions</Loading>;
  if (error) return <Notice>Couldn’t load the suggestions. {apiErrorMessage(error)}</Notice>;
  return (
    <div className="flex max-w-4xl flex-col gap-5">
      {pending.length === 0 ? (
        <Panel className="p-5">
          <PanelHeader
            title="Nothing waiting for review"
            intro={
              <>
                When the assistant, or an AI tool connected to OpenScale (see{' '}
                <Link className="os-link" to="/account">
                  Account
                </Link>
                ), proposes a saved query, quality rules or a pipeline for this project, it shows up here. Nothing changes until
                someone applies it.
              </>
            }
          />
        </Panel>
      ) : (
        pending.map((s) => <SuggestionCard key={s.id} suggestion={s} />)
      )}
      {decided.length > 0 && (
        <Panel className="flex flex-col gap-3 p-5">
          <PanelHeader title="Decided" />
          <ul className="m-0 flex list-none flex-col p-0">
            {decided.map((s, i) => (
              <li
                key={s.id}
                className="flex flex-wrap items-baseline gap-x-4 gap-y-0.5 py-2.5"
                style={{ borderTop: i ? '1px solid var(--border-subtle)' : undefined }}
              >
                <span className="w-24">
                  <StatusPill status={s.status === 'applied' ? 'good' : 'idle'}>{s.status === 'applied' ? 'Applied' : 'Dismissed'}</StatusPill>
                </span>
                <span className="min-w-0 flex-1 basis-60">{s.title}</span>
                <span className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
                  {kindLabel(s)}, by {s.decidedBy?.name || s.decidedBy?.email || 'someone'}
                </span>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  );
}

function SuggestionCard({ suggestion: s }: { suggestion: Suggestion }) {
  const { slug } = useCurrentProject();
  const canWrite = useCanWrite();
  const { user } = useSession();
  const decide = useDecideSuggestion(slug);
  const [error, setError] = useState('');
  const act = (action: 'apply' | 'dismiss') =>
    decide.mutate({ id: s.id, action }, { onError: (e) => setError(apiErrorMessage(e)), onSuccess: () => setError('') });
  const shownError = error || s.lastError;
  const old = replaces(s, { datasets: useDatasets().data ?? [], pipelines: usePipelines().data ?? [], queries: useSavedQueries().data ?? [] });

  return (
    <Panel className="flex flex-col gap-3 p-5">
      <PanelHeader
        title={s.title}
        intro={`Proposed by ${s.proposedBy.name || s.proposedBy.email || 'a former member'} on ${new Date(s.createdAt).toLocaleString()}`}
      >
        <Badge>{kindLabel(s)}</Badge>
      </PanelHeader>
      {s.rationale && <p className="m-0 max-w-[75ch] whitespace-pre-wrap">{s.rationale}</p>}
      <pre className="os-well os-font-mono m-0 max-h-96 overflow-auto whitespace-pre-wrap p-3 text-[13px] [overflow-wrap:anywhere]" tabIndex={0} aria-label="The proposed change">
        {changePreview(s)}
      </pre>
      {old && (
        <div className="flex flex-col gap-2">
          <Notice tone="warning">{old.summary}</Notice>
          <details>
            <summary className="os-link inline-block cursor-pointer text-[13px]">Show what is there now</summary>
            <pre className="os-well os-font-mono m-0 mt-2 max-h-96 overflow-auto whitespace-pre-wrap p-3 text-[13px] [overflow-wrap:anywhere]" tabIndex={0} aria-label="What is there now">
              {old.current}
            </pre>
          </details>
        </div>
      )}
      {shownError && <Notice>Couldn’t apply: {shownError}</Notice>}
      <div className="flex flex-wrap items-center gap-2">
        {canWrite && (
          <RunButton onClick={() => act('apply')} disabled={decide.isPending}>
            Apply
          </RunButton>
        )}
        {canDismiss(s, user.id, canWrite) && (
          <Button onClick={() => act('dismiss')} disabled={decide.isPending}>
            Dismiss
          </Button>
        )}
        {!canWrite && <span style={{ color: 'var(--text-muted)' }}>An editor applies suggestions.</span>}
      </div>
    </Panel>
  );
}
