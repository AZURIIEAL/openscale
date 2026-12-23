import type { AssistantProvider, AssistantReply, AssistantStep, ChatEntry } from './entities';

/** The server takes at most 40 turns, alternating, starting and ending with the user. */
const MAX_TURNS = 39;

/** The turns to send: the finished exchanges so far (a question left without
 * an answer is dropped) and the new question, trimmed to the newest turns. */
export function requestMessages(history: ChatEntry[], question: string): { role: 'user' | 'assistant'; text: string }[] {
  const pairs: { role: 'user' | 'assistant'; text: string }[] = [];
  for (let i = 0; i + 1 < history.length; i++) {
    const [q, a] = [history[i], history[i + 1]];
    if (q.role === 'user' && a.role === 'assistant' && q.text.trim() && a.text.trim()) {
      pairs.push({ role: 'user', text: q.text }, { role: 'assistant', text: a.text });
    }
  }
  const keep = pairs.slice(Math.max(0, pairs.length - (MAX_TURNS - 1)));
  return [...keep, { role: 'user', text: question.trim() }];
}

/** The answer's text. A model may propose a change and say nothing more. */
export function replyText(r: AssistantReply): string {
  if (r.reply) return r.reply;
  return r.steps.some((s) => s.suggestionId) ? 'Here is the change I propose. Nothing happens until someone applies it.' : '(no answer)';
}

/** The provider to ask: the one picked, while the install still has it. */
export function providerFor(providers: AssistantProvider[], picked: string | undefined): AssistantProvider | undefined {
  return providers.find((p) => p.id === picked) ?? providers[0];
}

/** Who gets the questions and data, for the notice under the question. */
export function leavesFor(p: AssistantProvider): string {
  return `${p.id === 'claude' ? 'the Claude API' : p.name} (${p.model})`;
}

const LABELS: Record<string, (input: Record<string, unknown>) => string> = {
  list_projects: () => 'Listed projects',
  project_overview: () => 'Read the project overview',
  list_datasets: () => 'Listed datasets',
  describe_dataset: (i) => `Read “${String(i.dataset ?? '')}”`,
  run_query: () => 'Ran a query',
  list_saved_queries: () => 'Read the saved queries',
  list_pipelines: () => 'Read the pipelines',
  recent_runs: () => 'Read recent runs',
  propose_change: (i) => `Proposed “${String(i.title ?? i.target ?? '')}”`,
  list_suggestions: () => 'Read the open suggestions',
};

/** A tool call in a few words, for the chips under an answer. */
export function stepLabel(step: AssistantStep): string {
  const label = LABELS[step.tool]?.(step.input ?? {}) ?? step.tool;
  return step.error ? `${label} (failed)` : label;
}
