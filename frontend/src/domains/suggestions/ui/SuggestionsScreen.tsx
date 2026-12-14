import { useState } from 'react';
import { Panel } from '@/shared/design-system/Panel';
import { RunButton } from '@/shared/design-system/RunButton';
import { ActionButton } from '@/domains/datasets/ui/ActionButton';
import { useCurrentProject, useCanWrite } from '@/shared/project/useCurrentProject';
import { useSession } from '@/shared/auth/useAuth';
import { apiErrorMessage } from '@/shared/auth/rules';
import { useDecideSuggestion, useSuggestions } from '../application/useSuggestions';
import { canDismiss, changePreview, kindLabel } from '../domain/rules';
import type { Suggestion } from '../domain/entities';

/** Suggestions: changes proposed for this project (mostly by AI assistants
 * acting as someone), waiting for a person to apply or dismiss them. */
export function SuggestionsScreen() {
  const { slug } = useCurrentProject();
  const { data, isLoading } = useSuggestions(slug);
  const pending = (data ?? []).filter((s) => s.status === 'pending');
  const decided = (data ?? []).filter((s) => s.status !== 'pending');

  if (isLoading) {
    return <div className="text-sm" style={{ color: 'var(--text-muted)' }}>Loading suggestions…</div>;
  }
  return (
    <div className="flex max-w-4xl flex-col gap-5">
      {pending.length === 0 ? (
        <Panel className="flex flex-col gap-1 p-6">
          <span className="text-sm font-medium" style={{ color: 'var(--text-heading)' }}>
            Nothing waiting for review
          </span>
          <span className="text-[13px]" style={{ color: 'var(--text-muted)' }}>
            When an AI assistant connected to OpenScale (see Account) proposes a saved query, quality rules or a pipeline for this
            project, it shows up here. Nothing changes until someone applies it.
          </span>
        </Panel>
      ) : (
        pending.map((s) => <SuggestionCard key={s.id} suggestion={s} />)
      )}
      {decided.length > 0 && (
        <Panel className="flex flex-col gap-2 p-6">
          <span className="os-font-mono text-[11px] uppercase tracking-[0.1em]" style={{ color: 'var(--text-subtle)' }}>
            Decided
          </span>
          <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-[13px]">
            {decided.map((s) => (
              <li key={s.id} style={{ color: 'var(--text-body)' }}>
                <span style={{ color: s.status === 'applied' ? 'var(--status-good, #16a34a)' : 'var(--text-muted)' }}>
                  {s.status === 'applied' ? 'Applied' : 'Dismissed'}
                </span>{' '}
                · {s.title} <span style={{ color: 'var(--text-muted)' }}>— {kindLabel(s)}, by {s.decidedBy?.name || s.decidedBy?.email || 'someone'}</span>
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

  return (
    <Panel className="flex flex-col gap-3 p-6">
      <div className="flex flex-col gap-1">
        <span className="os-font-mono text-[11px] uppercase tracking-[0.1em]" style={{ color: 'var(--text-subtle)' }}>
          {kindLabel(s)}
        </span>
        <span className="text-base font-medium" style={{ color: 'var(--text-heading)' }}>
          {s.title}
        </span>
        <span className="text-[12.5px]" style={{ color: 'var(--text-muted)' }}>
          Proposed by {s.proposedBy.name || s.proposedBy.email || 'a former member'} · {new Date(s.createdAt).toLocaleString()}
        </span>
      </div>
      {s.rationale && (
        <p className="m-0 whitespace-pre-wrap text-[13.5px]" style={{ color: 'var(--text-body)' }}>
          {s.rationale}
        </p>
      )}
      <pre className="os-well os-font-mono m-0 overflow-x-auto whitespace-pre-wrap rounded-lg p-3 text-[12px]" style={{ color: 'var(--text-heading)' }}>
        {changePreview(s)}
      </pre>
      {shownError && (
        <span className="text-[12.5px]" style={{ color: 'var(--status-crit, #dc2626)' }}>
          Couldn’t apply: {shownError}
        </span>
      )}
      <div className="flex items-center gap-2">
        {canWrite && (
          <RunButton onClick={() => act('apply')} disabled={decide.isPending}>
            Apply
          </RunButton>
        )}
        {canDismiss(s, user.id, canWrite) && (
          <ActionButton onClick={() => act('dismiss')} disabled={decide.isPending}>
            Dismiss
          </ActionButton>
        )}
        {!canWrite && (
          <span className="text-[12.5px]" style={{ color: 'var(--text-muted)' }}>
            An editor applies suggestions.
          </span>
        )}
      </div>
    </Panel>
  );
}
