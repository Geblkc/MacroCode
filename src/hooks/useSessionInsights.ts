import { useMemo } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useSessionStore } from '../store/session';
import { useSettingsStore } from '../store/settings';
import type { ContextUsage } from '../lib/engine/contextUsage';
import type { SessionInsights } from '../lib/sessionInsights';
import { getSessionInsights } from '../lib/sessionInsightsCache';
import type { ModelPrice, Provider } from '../types';

export interface SessionInsightsView {
  hasSession: boolean;
  name: string;
  model: string;
  provider: Provider | null;
  insights: SessionInsights;
  context: ContextUsage | null;
  /** Aktif oturum modelinin 1M token fiyatı (manuel veya katalog). */
  activePrice?: ModelPrice;
  /** Faz 7 (P0-D): TaskHeader çipi — asistan araç çağrılarının toplamı. */
  toolCallCount: number;
  /** Faz 7 (P0-D): ilk kullanıcı mesajından tek satırlık başlık (yoksa ''). */
  title: string;
}

const EMPTY_INSIGHTS: SessionInsights = {
  models: [],
  totals: {
    cost: 0,
    tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    messagesWithUsage: 0,
    unpricedModels: 0,
  },
  files: [],
  diff: { add: 0, del: 0, files: 0 },
  tasks: { items: [], done: 0, total: 0 },
  toolEvents: [],
  turns: [],
  currentTurn: null,
};

/**
 * Aktif oturumun Bağlam paneli verileri.
 *
 * Yalnız `usageRevision` / mesaj sayısı gibi türev sinyallerine bağlanır;
 * streaming metin deltaları O(mesaj) taramayı yeniden çalıştırmaz.
 */
export function useSessionInsights(): SessionInsightsView {
  const rev = useSessionStore((s) => s.usageRevision);
  const messageCount = useSessionStore((s) => {
    const sess = s.activeSessionId ? s.sessions.find((x) => x.id === s.activeSessionId) : null;
    return sess?.messages.length ?? 0;
  });
  const meta = useSessionStore(
    useShallow((s) => {
      const sess = s.activeSessionId ? s.sessions.find((x) => x.id === s.activeSessionId) : null;
      return {
        id: sess?.id ?? null,
        name: sess?.name ?? '',
        model: sess?.model ?? '',
        provider: sess?.provider ?? null,
      };
    }),
  );
  const prices = useSettingsStore((s) => s.prices);
  const customModels = useSettingsStore((s) => s.customModels);

  return useMemo(() => {
    // `rev` / mesaj sayısı / oturum meta yalnızca türevlerin tazelenme sinyalidir.
    void rev;
    void messageCount;
    void meta.name;
    void meta.model;
    void meta.provider;
    const sess = meta.id
      ? (useSessionStore.getState().sessions.find((s) => s.id === meta.id) ?? null)
      : null;
    if (!sess) {
      return {
        hasSession: false,
        name: '',
        model: '',
        provider: null,
        insights: EMPTY_INSIGHTS,
        context: null,
        toolCallCount: 0,
        title: '',
      };
    }
    // 5 bileşen aynı türevleri istiyor: modül düzeyi önbellek (oturum +
    // usageRevision + model + fiyat referansı) taramayı tekrarı önler.
    const derived = getSessionInsights({
      sessionId: sess.id,
      rev,
      messageCount: sess.messages.length,
      messages: sess.messages,
      model: sess.model,
      prices,
      customModels,
    });
    return {
      hasSession: true,
      name: sess.name,
      model: sess.model,
      provider: sess.provider,
      insights: derived.insights,
      context: derived.context,
      activePrice: derived.activePrice,
      toolCallCount: derived.toolCallCount,
      title: derived.title,
    };
  }, [meta.id, meta.name, meta.model, meta.provider, rev, messageCount, prices, customModels]);
}
