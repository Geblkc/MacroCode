/**
 * `useSessionInsights` türevlerinin modül düzeyi önbelleği.
 *
 * `buildSessionInsights` + `contextUsage` mesaj listesini baştan sona tarar.
 * Bu hook 5 ayrı bileşende çağrılıyor (`InputBar`, `TaskHeader`,
 * `OverviewPanel`, `ContextPanel`, `ArtifactsPane`); önbellek olmadan aynı
 * tarama her `usageRevision` artışında 5 kez yapılıyordu.
 *
 * Anahtar oturum kimliğidir; geçerlilik `usageRevision`, mesaj sayısı, model
 * ve fiyat tablosu referanslarıyla denetlenir — **mesaj dizisi referansı
 * bilinçli olarak anahtarda yoktur**: token deltaları her seferinde yeni bir
 * `messages` dizisi üretir ama `usageRevision` ve mesaj sayısı değişmez;
 * `buildSessionInsights` içeriğini etkileyen her yol (mesaj ekleme/silme,
 * tool sonucu, usage/lastRequest, compaction, akış bitişi) `usageRevision`'ı
 * artırır (bkz. `store/session.ts`).
 */
import type { CustomModel, Message, ModelPrice } from '../types';
import { buildSessionInsights } from './sessionInsights';
import type { SessionInsights } from './sessionInsights';
import { contextUsage } from './engine/contextUsage';
import type { ContextUsage } from './engine/contextUsage';
import { getModel } from './providers';

export interface SessionInsightsEntry {
  insights: SessionInsights;
  context: ContextUsage;
  activePrice?: ModelPrice;
  /**
   * Faz 7 (P0-D) — TaskHeader'ın başlık ve araç sayacı da buradan gelir.
   * Önceden ikisi de `session.messages` üzerinden her deltada baştan taranıyordu
   * (satır başına reduce/find). Aynı türev sinyaliyle önbelleğe alınınca
   * streaming sırasında bu taramalar hiç koşmaz.
   */
  toolCallCount: number;
  /** İlk kullanıcı mesajının tek satırlık başlığı (yoksa ''). */
  title: string;
}

interface CacheEntry {
  /** Anahtar sinyalleri. */
  rev: number;
  messageCount: number;
  model: string;
  pricesRef: Record<string, ModelPrice>;
  customsRef: CustomModel[];
  /** Dönen değer (dışarıya yalnız bu alanlar sızar). */
  value: SessionInsightsEntry;
}

const cache = new Map<string, CacheEntry>();

export interface InsightsCacheKey {
  sessionId: string;
  rev: number;
  messageCount: number;
  messages: Message[];
  model: string;
  prices: Record<string, ModelPrice>;
  customModels: CustomModel[];
}

/** `messages` yalnız hesaplama girdisidir, anahtarın parçası değil (bkz. üstteki not). */

function build(key: InsightsCacheKey): SessionInsightsEntry {
  const { messages, model, prices, customModels } = key;
  const priceCache = new Map<string, ModelPrice | undefined>();
  const priceOf = (modelId: string) => {
    const explicit = prices[modelId];
    if (explicit) return explicit;
    if (priceCache.has(modelId)) return priceCache.get(modelId);
    const found = getModel(modelId, customModels)?.catalogPrice;
    priceCache.set(modelId, found);
    return found;
  };
  return {
    insights: buildSessionInsights(messages, model, priceOf),
    context: contextUsage(messages, model, customModels),
    activePrice: priceOf(model),
    toolCallCount: countToolCalls(messages),
    title: sessionTitle(messages),
  };
}

/** Asistan mesajlarındaki araç çağrılarının toplamı (TaskHeader çipi). */
export function countToolCalls(messages: Message[]): number {
  let n = 0;
  for (const m of messages) {
    if (m.role === 'assistant') n += m.toolCalls?.length ?? 0;
  }
  return n;
}

/** Oturumun ilk anlamlı kullanıcı mesajından tek satırlık başlık. */
export function sessionTitle(messages: Message[]): string {
  for (const m of messages) {
    if (m.role !== 'user') continue;
    const trimmed = m.content.trim();
    if (!trimmed) continue;
    return trimmed.split('\n')[0] ?? '';
  }
  return '';
}

/** Önbellekten (veya yoksa hesaplayarak) türevleri döndürür. */
export function getSessionInsights(key: InsightsCacheKey): SessionInsightsEntry {
  const hit = cache.get(key.sessionId);
  if (
    hit &&
    hit.rev === key.rev &&
    hit.messageCount === key.messageCount &&
    hit.model === key.model &&
    hit.pricesRef === key.prices &&
    hit.customsRef === key.customModels
  ) {
    return hit.value;
  }
  const value = build(key);
  cache.set(key.sessionId, {
    rev: key.rev,
    messageCount: key.messageCount,
    model: key.model,
    pricesRef: key.prices,
    customsRef: key.customModels,
    value,
  });
  return value;
}

/** Oturum kalıcı olarak silindiğinde kaydı düşür. */
export function dropSessionInsights(sessionId: string): void {
  cache.delete(sessionId);
}

/** Yalnız test/teşhis için: önbellekteki oturum sayısı. */
export function sessionInsightsCacheSize(): number {
  return cache.size;
}

/** Yalnız test için: önbelleği boşalt. */
export function clearSessionInsightsCache(): void {
  cache.clear();
}
