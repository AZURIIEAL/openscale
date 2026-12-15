import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Panel } from '@/shared/design-system/Panel';
import { RunButton } from '@/shared/design-system/RunButton';
import { ActionButton } from '@/domains/datasets/ui/ActionButton';
import { useCurrentProject } from '@/shared/project/useCurrentProject';
import { aiAccessAllowed } from '@/shared/project/rules';
import { apiErrorMessage } from '@/shared/auth/rules';
import { useAsk, useAssistantStatus, useChatStore } from '../application/useAssistant';
import { stepLabel } from '../domain/rules';
import type { ChatEntry } from '../domain/entities';

const EMPTY: ChatEntry[] = [];

/** Assistant: a chat about this project. It reads with the signed-in
 * person's own permissions and can only propose changes (see Suggestions). */
export function AssistantScreen() {
  const { slug, project } = useCurrentProject();
  const status = useAssistantStatus();
  const chat = useChatStore((s) => s.chats[slug] ?? EMPTY);
  const clear = useChatStore((s) => s.clear);
  const ask = useAsk(slug);
  const [question, setQuestion] = useState('');
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'end' });
  }, [chat.length, ask.isPending]);

  if (status.isLoading) {
    return <div className="text-sm" style={{ color: 'var(--text-muted)' }}>Loading…</div>;
  }
  if (!status.data?.enabled) {
    return (
      <Notice title="The assistant is off on this install">
        An administrator turns it on by setting <code>OPENSCALE_ASSISTANT_API_KEY</code> (a Claude API key) for the
        control-plane and restarting it. Questions, and the data the assistant reads to answer them, are then sent to the
        Claude API, so this is a choice for whoever runs the install. Without it, everything else stays inside the install.
      </Notice>
    );
  }
  if (project && !aiAccessAllowed(project)) {
    return (
      <Notice title="AI access is off for this project">
        An admin turned AI access off on the project's Home screen, so neither the assistant nor connected AI tools can read it.
      </Notice>
    );
  }

  const send = () => {
    const q = question.trim();
    if (!q || ask.isPending) return;
    setQuestion('');
    ask.mutate(q);
  };

  return (
    <div className="flex max-w-4xl flex-col gap-4">
      {chat.length === 0 && (
        <Notice title="Ask about this project">
          The assistant reads datasets, runs queries and looks at pipelines as you, with your permissions. It can propose a
          saved query, quality rules or a pipeline; those wait under Suggestions until an editor applies them.
        </Notice>
      )}
      {chat.map((entry, i) => (
        <Bubble key={i} entry={entry} />
      ))}
      {ask.isPending && (
        <div className="text-[13px]" style={{ color: 'var(--text-muted)' }}>
          Thinking…
        </div>
      )}
      {ask.isError && (
        <span className="text-[12.5px]" style={{ color: 'var(--status-crit, #dc2626)' }}>
          {apiErrorMessage(ask.error)}
        </span>
      )}
      <div ref={end} />
      <Panel className="flex flex-col gap-2 p-4">
        <textarea
          aria-label="Question"
          className="os-well min-h-[72px] w-full resize-y rounded-lg p-3 text-[13.5px]"
          style={{ color: 'var(--text-heading)' }}
          placeholder="e.g. Which dataset has the most rows? Propose a query for monthly totals."
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              send();
            }
          }}
        />
        <div className="flex items-center gap-2">
          <RunButton onClick={send} disabled={!question.trim() || ask.isPending}>
            Ask
          </RunButton>
          {chat.length > 0 && <ActionButton onClick={() => clear(slug)}>New conversation</ActionButton>}
          <span className="ml-auto text-[11.5px]" style={{ color: 'var(--text-subtle)' }}>
            {status.data.model} · sent to the Claude API
          </span>
        </div>
      </Panel>
    </div>
  );
}

function Notice({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Panel className="flex flex-col gap-1 p-6">
      <span className="text-sm font-medium" style={{ color: 'var(--text-heading)' }}>
        {title}
      </span>
      <span className="text-[13px]" style={{ color: 'var(--text-muted)' }}>
        {children}
      </span>
    </Panel>
  );
}

function Bubble({ entry }: { entry: ChatEntry }) {
  const mine = entry.role === 'user';
  return (
    <Panel className={`flex flex-col gap-2 p-4 ${mine ? 'ml-16' : 'mr-16'}`}>
      <span className="os-font-mono text-[11px] uppercase tracking-[0.1em]" style={{ color: 'var(--text-subtle)' }}>
        {mine ? 'You' : 'Assistant'}
      </span>
      <p className="m-0 whitespace-pre-wrap text-[13.5px]" style={{ color: 'var(--text-body)' }}>
        {entry.text}
      </p>
      {entry.steps && entry.steps.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {entry.steps.map((s, i) => (
            <span
              key={i}
              className="os-well rounded-md px-2 py-0.5 text-[11.5px]"
              style={{ color: s.error ? 'var(--status-crit, #dc2626)' : 'var(--text-muted)' }}
            >
              {stepLabel(s)}
            </span>
          ))}
        </div>
      )}
    </Panel>
  );
}
