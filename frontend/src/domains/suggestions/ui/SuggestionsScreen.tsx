import { Link } from 'react-router-dom';
import { Loading, Notice } from '@/shared/design-system/Notice';
import { Panel } from '@/shared/design-system/Panel';
import { PanelHeader } from '@/shared/design-system/PanelHeader';
import { StatusPill } from '@/shared/design-system/StatusPill';
import { useCurrentProject } from '@/shared/project/useCurrentProject';
import { apiErrorMessage } from '@/shared/auth/rules';
import { useSuggestions } from '../application/useSuggestions';
import { kindLabel } from '../domain/rules';
import { SuggestionCard } from './SuggestionCard';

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
