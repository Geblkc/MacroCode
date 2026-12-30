import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Message, ProviderId, Session } from '@/types';
import { defaultModelFor } from '@/lib/providers';
import { useSettingsStore } from './settings';

export function createId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

interface SessionState {
  sessions: Session[];
  activeId: string | null;
  streaming: boolean;
  streamingSessionId: string | null;
  streamingMessageId: string | null;

  createSession: () => Session;
  setActive: (id: string) => void;
  deleteSession: (id: string) => void;
  renameSession: (id: string, name: string) => void;
  addMessage: (sessionId: string, message: Message) => void;
  updateMessage: (sessionId: string, messageId: string, patch: Partial<Message>) => void;
  removeMessage: (sessionId: string, messageId: string) => void;
  updateSessionModel: (sessionId: string, provider: ProviderId, model: string) => void;
  setStreaming: (on: boolean, sessionId?: string | null, messageId?: string | null) => void;
  activeSession: () => Session | null;
}

export const useSessionStore = create<SessionState>()(
  persist(
    (set, get) => ({
      sessions: [],
      activeId: null,
      streaming: false,
      streamingSessionId: null,
      streamingMessageId: null,

      createSession: () => {
        const settings = useSettingsStore.getState();
        const now = Date.now();
        const session: Session = {
          id: createId(),
          name: '',
          createdAt: now,
          updatedAt: now,
          provider: settings.provider,
          model: settings.model || defaultModelFor(settings.provider),
          systemPrompt: settings.systemPrompt,
          messages: [],
        };
        set((s) => ({ sessions: [session, ...s.sessions], activeId: session.id }));
        return session;
      },
      setActive: (activeId) => set({ activeId }),
      deleteSession: (id) =>
        set((s) => {
          const sessions = s.sessions.filter((x) => x.id !== id);
          const activeId = s.activeId === id ? (sessions[0]?.id ?? null) : s.activeId;
          return { sessions, activeId };
        }),
      renameSession: (id, name) =>
        set((s) => ({
          sessions: s.sessions.map((x) =>
            x.id === id ? { ...x, name: name.trim() || x.name, updatedAt: Date.now() } : x,
          ),
        })),
      addMessage: (sessionId, message) =>
        set((s) => ({
          sessions: s.sessions.map((session) => {
            if (session.id !== sessionId) return session;
            const isFirstUser =
              message.role === 'user' && !session.messages.some((m) => m.role === 'user');
            return {
              ...session,
              name: isFirstUser
                ? message.content.trim().replace(/\s+/g, ' ').slice(0, 40) || session.name
                : session.name,
              messages: [...session.messages, message],
              updatedAt: Date.now(),
            };
          }),
        })),
      updateMessage: (sessionId, messageId, patch) =>
        set((s) => ({
          sessions: s.sessions.map((session) =>
            session.id === sessionId
              ? {
                  ...session,
                  messages: session.messages.map((m) =>
                    m.id === messageId ? { ...m, ...patch } : m,
                  ),
                  updatedAt: Date.now(),
                }
              : session,
          ),
        })),
      removeMessage: (sessionId, messageId) =>
        set((s) => ({
          sessions: s.sessions.map((session) =>
            session.id === sessionId
              ? { ...session, messages: session.messages.filter((m) => m.id !== messageId) }
              : session,
          ),
        })),
      updateSessionModel: (sessionId, provider, model) =>
        set((s) => ({
          sessions: s.sessions.map((session) =>
            session.id === sessionId ? { ...session, provider, model } : session,
          ),
          activeId: s.activeId,
        })),
      setStreaming: (on, sessionId = null, messageId = null) =>
        set({
          streaming: on,
          streamingSessionId: on ? sessionId : null,
          streamingMessageId: on ? messageId : null,
        }),
      activeSession: () => {
        const { sessions, activeId } = get();
        return sessions.find((s) => s.id === activeId) ?? sessions[0] ?? null;
      },
    }),
    {
      name: 'macrocode-mobile-sessions',
      version: 1,
      partialize: (s) => ({ sessions: s.sessions, activeId: s.activeId }),
    },
  ),
);
