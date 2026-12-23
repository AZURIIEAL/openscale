import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Badge } from '@/shared/design-system/Badge';
import { Loading, Notice } from '@/shared/design-system/Notice';
import { Panel } from '@/shared/design-system/Panel';
import { PanelHeader } from '@/shared/design-system/PanelHeader';
import { RunButton } from '@/shared/design-system/RunButton';
import { Button } from '@/shared/design-system/Button';
import { SegmentedToggle } from '@/shared/design-system/SegmentedToggle';
import { useCurrentProject } from '@/shared/project/useCurrentProject';
import { aiAccessAllowed } from '@/shared/project/rules';
import { apiErrorMessage } from '@/shared/auth/rules';
import { useAsk, useAssistantStatus, useChatStore } from '../application/useAssistant';
import { leavesFor, providerFor, stepLabel } from '../domain/rules';
import type { ChatEntry } from '../domain/entities';
import { Answer } from './Answer';

const EMPTY: ChatEntry[] = [];

/** Assistant: a chat about this project. It reads with the signed-in
 * person's own permissions and can only propose changes (see Suggestions). */
export function AssistantScreen() {
  const { slug, project } = useCurrentProject();
  const status = useAssistantStatus();
  const chat = useChatStore((s) => s.chats[slug] ?? EMPTY);
  const clear = useChatStore((s) => s.clear);
  const pick = useChatStore((s) => s.pick);
  const provider = providerFor(status.data?.providers ?? [], useChatStore((s) => s.provider));
  const ask = useAsk(slug, provider?.id ?? '');
  const [question, setQuestion] = useState('');
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'end' });
  }, [chat.length, ask.isPending]);

  if (status.isLoading) return <Loading>Loading the assistant</Loading>;
  if (status.isError) return <Notice>Couldn’t reach the assistant. {apiErrorMessage(status.error)}</Notice>;
  if (!status.data?.enabled || !provider) {
    return (
      <Explain title="The assistant is off on this install">
        An administrator turns it on by setting <code>OPENSCALE_ASSISTANT_API_KEY</code> (a Claude API key),{' '}
        <code>OPENSCALE_GROQ_API_KEY</code> (a Groq key) or both for the control-plane and restarting it. Questions, and
        the data the assistant reads to answer them, are then sent to that company, so this is a choice for whoever runs the install. Without it, everything else stays inside the install.
      </Explain>
    );
  }
  if (project && !aiAccessAllowed(project)) {
    return (
      <Explain title="AI access is off for this project">
        An admin turned AI access off on the project’s Home screen, so neither the assistant nor connected AI tools can read it.
      </Explain>
    );
  }

  const send = () => {
    const q = question.trim();
    if (!q || ask.isPending) return;
    setQuestion('');
    ask.mutate(q);
  };

  return (
    <div className="flex max-w-3xl flex-col gap-5">
      {chat.length === 0 && (
        <Explain title="Ask about this project">
          The assistant reads datasets, runs queries and looks at pipelines as you, with your permissions. It can propose a
          saved query, quality rules or a pipeline; those wait under{' '}
          <Link className="os-link" to={`/p/${slug}/suggestions`}>
            Suggestions
          </Link>{' '}
          until an editor applies them.
        </Explain>
      )}
      {chat.length > 0 && (
        <ol className="m-0 flex list-none flex-col gap-5 p-0" aria-label="Conversation">
          {chat.map((entry, i) => (
            <Message key={i} entry={entry} />
          ))}
        </ol>
      )}
      {ask.isPending && <Loading>Reading and thinking</Loading>}
      {ask.isError && <Notice>{apiErrorMessage(ask.error)}</Notice>}
      <Panel className="flex flex-col gap-3 p-4">
        <label className="flex flex-col gap-1.5">
          <span className="os-label">Your question</span>
          <textarea
            className="os-field min-h-[76px] w-full resize-y"
            placeholder="Which dataset has the most rows? Propose a query for monthly totals."
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send();
              }
            }}
          />
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <RunButton onClick={send} disabled={!question.trim() || ask.isPending}>
            Ask
          </RunButton>
          {chat.length > 0 && <Button onClick={() => clear(slug)}>New conversation</Button>}
          {status.data.providers.length > 1 && (
            <div role="group" aria-label="Answered by" className="ml-auto">
              <SegmentedToggle items={status.data.providers.map((p) => ({ value: p.id, label: p.name }))} value={provider.id} onChange={pick} />
            </div>
          )}
        </div>
        <Notice tone="info">
          Leaves this install: your questions, and the data read to answer them, are sent to {leavesFor(provider)}.
          {status.data.providers.length > 1 && chat.length > 0 && ' That includes this conversation so far.'}
        </Notice>
      </Panel>
      <div ref={end} className="-mt-5" />
    </div>
  );
}

function Explain({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Panel className="max-w-3xl p-5">
      <PanelHeader title={title} intro={children} />
    </Panel>
  );
}

/** What the person asked sits in a tinted block; the answer is formatted text on
 * the page, followed by what the assistant read to get there. */
function Message({ entry }: { entry: ChatEntry }) {
  if (entry.role === 'user') {
    return (
      <li className="ml-8 max-w-[62ch] self-end rounded-[10px] px-4 py-2.5 sm:ml-20" style={{ background: 'var(--surface-card)', border: '1px solid var(--border-default)' }}>
        <span className="sr-only">You: </span>
        <p className="m-0 whitespace-pre-wrap [overflow-wrap:anywhere]" style={{ color: 'var(--text-heading)' }}>
          {entry.text}
        </p>
      </li>
    );
  }
  return (
    <li className="flex flex-col gap-2.5">
      <span className="sr-only">Assistant: </span>
      <Answer text={entry.text} />
      {entry.steps && entry.steps.length > 0 && (
        <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0" aria-label="What the assistant did">
          {entry.steps.map((s, i) => (
            <li key={i}>
              <Badge tone={s.error ? 'danger' : 'neutral'}>{stepLabel(s)}</Badge>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}
