import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { create } from 'zustand';
import { httpAssistantGateway } from '../infrastructure/httpAssistantGateway';
import { replyText, requestMessages } from '../domain/rules';
import { suggestionsKey } from '@/domains/suggestions/application/useSuggestions';
import type { ChatEntry } from '../domain/entities';

const gateway = httpAssistantGateway;

export function useAssistantStatus() {
  return useQuery({ queryKey: ['assistant', 'status'], queryFn: () => gateway.status(), staleTime: 5 * 60_000 });
}

/** Each project's conversation, kept while the tab is open. */
interface ChatStore {
  chats: Record<string, ChatEntry[]>;
  /** The provider picked, by id; undefined is the install's default. */
  provider?: string;
  pick: (provider: string) => void;
  append: (slug: string, entry: ChatEntry) => void;
  clear: (slug: string) => void;
}
export const useChatStore = create<ChatStore>((set) => ({
  chats: {},
  pick: (provider) => set({ provider }),
  append: (slug, entry) => set((s) => ({ chats: { ...s.chats, [slug]: [...(s.chats[slug] ?? []), entry] } })),
  clear: (slug) => set((s) => ({ chats: { ...s.chats, [slug]: [] } })),
}));

/** Asks a question; the answer (or the error, as an answer) joins the chat.
 * A proposal it made shows up under Suggestions, so those are refetched. */
export function useAsk(slug: string, provider: string) {
  const queryClient = useQueryClient();
  const append = useChatStore((s) => s.append);
  return useMutation({
    mutationFn: async (question: string) => {
      const history = useChatStore.getState().chats[slug] ?? [];
      const messages = requestMessages(history, question);
      append(slug, { role: 'user', text: question.trim() });
      return gateway.ask(slug, messages, provider);
    },
    onSuccess: (r) => {
      append(slug, { role: 'assistant', text: replyText(r), steps: r.steps, next: r.next });
      if (r.steps.some((s) => s.tool === 'propose_change' && !s.error)) {
        void queryClient.invalidateQueries({ queryKey: suggestionsKey(slug) });
      }
    },
  });
}
