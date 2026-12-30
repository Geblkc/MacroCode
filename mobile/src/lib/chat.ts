import { PROVIDERS, normalizeBaseUrl, streamChat } from '@/lib/providers';
import { createId, useSessionStore } from '@/store/session';
import { useSettingsStore } from '@/store/settings';
import type { ChatMessage, Message, ProviderId, Session } from '@/types';

let controller: AbortController | null = null;

export type SendOutcome = 'ok' | 'noKey' | 'empty' | 'busy';

function baseUrlFor(provider: ProviderId): string {
  const settings = useSettingsStore.getState();
  const override = settings.baseUrls[provider];
  if (override) return normalizeBaseUrl(provider, override);
  if (provider === 'ollama' && settings.keys.ollama) {
    return normalizeBaseUrl(provider, settings.keys.ollama);
  }
  return normalizeBaseUrl(provider, '');
}

function apiKeyFor(provider: ProviderId): string {
  const settings = useSettingsStore.getState();
  if (provider === 'ollama') return 'ollama';
  return settings.keys[provider] ?? '';
}

function toProviderMessages(session: Session): ChatMessage[] {
  const list: ChatMessage[] = [];
  for (const m of session.messages) {
    if (!m.content.trim()) continue;
    if (m.error && !m.content.trim()) continue;
    if (m.aborted && !m.content.trim()) continue;
    list.push({ role: m.role, content: m.content });
  }
  return list;
}

/** Yeni kullanıcı mesajı ekler ve yanıtı akıtır. */
export async function sendMessage(text: string): Promise<SendOutcome> {
  const trimmed = text.trim();
  if (!trimmed) return 'empty';
  if (useSessionStore.getState().streaming) return 'busy';

  let session = useSessionStore.getState().activeSession();
  if (!session) session = useSessionStore.getState().createSession();

  const provider = session.provider;
  if (provider !== 'ollama' && !useSettingsStore.getState().hasKey(provider)) return 'noKey';

  const now = Date.now();
  const userMessage: Message = {
    id: createId(),
    role: 'user',
    content: trimmed,
    timestamp: now,
  };
  useSessionStore.getState().addMessage(session.id, userMessage);
  return runTurn(session.id);
}

/** Son asistan yanıtını silip aynı kullanıcı mesajıyla yeniden dener. */
export async function regenerate(): Promise<SendOutcome> {
  if (useSessionStore.getState().streaming) return 'busy';
  const session = useSessionStore.getState().activeSession();
  if (!session) return 'empty';
  const last = session.messages[session.messages.length - 1];
  if (!last || last.role !== 'assistant') return 'empty';
  if (session.provider !== 'ollama' && !useSettingsStore.getState().hasKey(session.provider)) {
    return 'noKey';
  }
  useSessionStore.getState().removeMessage(session.id, last.id);
  return runTurn(session.id);
}

async function runTurn(sessionId: string): Promise<SendOutcome> {
  const store = useSessionStore.getState();
  const session = store.sessions.find((s) => s.id === sessionId);
  if (!session) return 'empty';
  const provider = session.provider;
  const model = session.model;
  const effectiveSystemPrompt = session.systemPrompt || useSettingsStore.getState().systemPrompt;
  const history = toProviderMessages(session);
  if (!history.some((m) => m.role === 'user')) return 'empty';

  const assistant: Message = {
    id: createId(),
    role: 'assistant',
    content: '',
    timestamp: Date.now(),
    provider,
    model,
  };
  store.addMessage(sessionId, assistant);
  store.setStreaming(true, sessionId, assistant.id);

  controller = new AbortController();
  let sawContent = false;
  try {
    const result = await streamChat({
      provider,
      apiKey: apiKeyFor(provider),
      model,
      baseUrl: baseUrlFor(provider),
      systemPrompt: effectiveSystemPrompt,
      messages: history,
      signal: controller.signal,
      onDelta: (delta) => {
        sawContent = true;
        const cur = useSessionStore
          .getState()
          .sessions.find((s) => s.id === sessionId)
          ?.messages.find((m) => m.id === assistant.id);
        useSessionStore
          .getState()
          .updateMessage(sessionId, assistant.id, { content: (cur?.content ?? '') + delta });
      },
      onReasoning: (delta) => {
        const cur = useSessionStore
          .getState()
          .sessions.find((s) => s.id === sessionId)
          ?.messages.find((m) => m.id === assistant.id);
        useSessionStore
          .getState()
          .updateMessage(sessionId, assistant.id, { reasoning: (cur?.reasoning ?? '') + delta });
      },
    });
    if (!result.content && !sawContent) {
      useSessionStore.getState().updateMessage(sessionId, assistant.id, {
        error: 'empty',
      });
    }
  } catch (err) {
    const isAbort =
      (err instanceof DOMException && err.name === 'AbortError') ||
      (err instanceof Error && err.name === 'AbortError');
    if (isAbort) {
      useSessionStore.getState().updateMessage(sessionId, assistant.id, { aborted: true });
    } else {
      const message = err instanceof Error ? err.message : String(err);
      useSessionStore.getState().updateMessage(sessionId, assistant.id, {
        error: message || 'unknown',
      });
    }
  } finally {
    controller = null;
    useSessionStore.getState().setStreaming(false);
  }
  return 'ok';
}

/** Süren yanıtı durdurur (kısmi içerik korunur). */
export function abortStream(): void {
  controller?.abort();
}

export function providerMeta(provider: ProviderId) {
  return PROVIDERS[provider];
}
