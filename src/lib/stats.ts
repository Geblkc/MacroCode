import type { UsageEvent } from '../types';
import { readUsageEvents } from './db';

/** Kullanım olayı filtresi — tüm alanlar primitive (persist güvenli). */
export interface UsageFilter {
  /** Son N gün (bugün dahil). 0/undefined = tüm geçmiş. */
  days?: number;
  /** Sağlayıcı kimliği (tam eşleşme). */
  provider?: string;
  /** Model kimliği (tam eşleşme). */
  model?: string;
}

/** Bir günün başlangıcı (yerel saat). */
export function startOfLocalDay(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Yerel gün anahtarı (`YYYY-MM-DD`) — UTC kayması yok. */
export function dayKey(ts: number): string {
  const d = new Date(ts);
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${month}-${day}`;
}

/**
 * Olayları filtreler.
 *
 * `days` penceresi **yerel gün sınırına** hizalanır: 7 gün = bugün + önceki
 * 6 gün. Böylece tablo her zaman tam günlerden oluşur (kısmi ilk gün olmaz).
 */
export function filterUsageEvents(events: UsageEvent[], filter: UsageFilter = {}): UsageEvent[] {
  const { days, provider, model } = filter;
  let since = Number.NEGATIVE_INFINITY;
  if (days && days > 0) {
    since = startOfLocalDay(Date.now()) - (days - 1) * 86_400_000;
  }
  return events.filter((e) => {
    if (e.ts < since) return false;
    if (provider && e.provider !== provider) return false;
    if (model && e.model !== model) return false;
    return true;
  });
}

/** Tüm kullanım olaylarını okur (filtreleme çağırana aittir). */
export const getAllUsageEvents = (): Promise<UsageEvent[]> => readUsageEvents();

/** Cache tasarrufu (okunan + yazılan cache token). */
export const calculateCacheSavings = (events: UsageEvent[]) => {
  return events.reduce((sum, event) => sum + event.cacheReadTokens + event.cacheWriteTokens, 0);
};

/** Tek bir kırılım satırı (gün · model · sağlayıcı). */
export interface UsageBucket {
  /** Toplam maliyet (USD). */
  cost: number;
  /** Girdi + çıktı token. */
  tokens: number;
  inputTokens: number;
  outputTokens: number;
  requests: number;
  /** Bu grupta görülen tekil oturum sayısı. */
  sessions: number;
}

/** Gün bazlı satır (tarihe göre artan). */
export interface UsageDayRow extends UsageBucket {
  /** Yerel gün anahtarı `YYYY-MM-DD` (kararlı React key). */
  day: string;
  /** Gün başlangıcı (yerel, epoch ms) — biçimlendirme için. */
  timestamp: number;
}

/** Model bazlı satır. */
export interface UsageModelRow extends UsageBucket {
  model: string;
  /** Modelin görüldüğü sağlayıcı; bilinmiyorsa boş metin. */
  provider: string;
}

/** Sağlayıcı bazlı satır. */
export interface UsageProviderRow extends UsageBucket {
  provider: string;
}

/**
 * C4 — ajan bazlı satır.
 *
 * `agentId` `lead` ise koordinatör, aksi halde worker profil kimliğidir.
 * Eski kayıtlarda alan yok → `lead` sayılır (`aggregateByAgent` bunu yapar).
 */
export interface UsageAgentRow extends UsageBucket {
  agentId: string;
  /** İsteği yapan ajanın modelleri (görülen ilk; UI'da ek bilgi). */
  models: string[];
}

const emptyBucket = (): UsageBucket => ({
  cost: 0,
  tokens: 0,
  inputTokens: 0,
  outputTokens: 0,
  requests: 0,
  sessions: 0,
});

/** Gruplama ortak işi: sayaç birikimi + tekil oturum kümesi. */
function accumulate<K>(
  events: UsageEvent[],
  keyOf: (e: UsageEvent) => K,
): Map<K, UsageBucket & { sessionIds: Set<string> }> {
  const grouped = new Map<K, UsageBucket & { sessionIds: Set<string> }>();
  for (const e of events) {
    const key = keyOf(e);
    let bucket = grouped.get(key);
    if (!bucket) {
      bucket = { ...emptyBucket(), sessionIds: new Set<string>() };
      grouped.set(key, bucket);
    }
    bucket.cost += e.costUsd;
    bucket.inputTokens += e.inputTokens;
    bucket.outputTokens += e.outputTokens;
    bucket.tokens += e.inputTokens + e.outputTokens;
    bucket.requests += 1;
    bucket.sessionIds.add(e.sessionId);
    bucket.sessions = bucket.sessionIds.size;
  }
  return grouped;
}

/** Kümeden dışa aktarılacak sayısal alanlar. */
function numbersOf(b: UsageBucket): UsageBucket {
  return {
    cost: b.cost,
    tokens: b.tokens,
    inputTokens: b.inputTokens,
    outputTokens: b.outputTokens,
    requests: b.requests,
    sessions: b.sessions,
  };
}

/** Gün bazlı kullanım — tarihe göre artan (tablo ters çevirir). */
export function aggregateByDay(events: UsageEvent[]): UsageDayRow[] {
  const grouped = accumulate(events, (e) => dayKey(e.ts));
  return [...grouped.entries()]
    .map(([day, b]) => ({
      day,
      timestamp: new Date(`${day}T00:00:00`).getTime(),
      ...numbersOf(b),
    }))
    .sort((a, b) => a.day.localeCompare(b.day));
}

/** Model bazlı kırılım — istek sayısına göre azalan. */
export function aggregateByModel(events: UsageEvent[]): UsageModelRow[] {
  const providers = new Map<string, string>();
  for (const e of events) {
    const key = e.model || 'unknown';
    if (!providers.has(key) && e.provider) providers.set(key, e.provider);
  }
  const grouped = accumulate(events, (e) => e.model || 'unknown');
  return [...grouped.entries()]
    .map(([model, b]) => ({ model, provider: providers.get(model) ?? '', ...numbersOf(b) }))
    .sort((a, b) => b.requests - a.requests || b.cost - a.cost);
}

/** Sağlayıcı bazlı kırılım — istek sayısına göre azalan. */
export function aggregateByProvider(events: UsageEvent[]): UsageProviderRow[] {
  const grouped = accumulate(events, (e) => e.provider || 'unknown');
  return [...grouped.entries()]
    .map(([provider, b]) => ({ provider, ...numbersOf(b) }))
    .sort((a, b) => b.requests - a.requests || b.cost - a.cost);
}

/**
 * C4 — ajan bazlı kırılım (koordinatör + worker'lar).
 *
 * `agentId` alanı eklenmeden önceki kayıtlar `lead` sayılır; böylece eski
 * veri de tek satırda görünür (kaybolmaz, yanlış ajana atfedilmez).
 */
export function aggregateByAgent(events: UsageEvent[]): UsageAgentRow[] {
  const models = new Map<string, string[]>();
  for (const e of events) {
    const key = e.agentId || 'lead';
    const list = models.get(key) ?? [];
    if (e.model && !list.includes(e.model)) list.push(e.model);
    models.set(key, list);
  }
  const grouped = accumulate(events, (e) => e.agentId || 'lead');
  return [...grouped.entries()]
    .map(([agentId, b]) => ({
      agentId,
      models: models.get(agentId) ?? [],
      ...numbersOf(b),
    }))
    .sort((a, b) => b.requests - a.requests || b.cost - a.cost);
}

/** Filtre listeleri için veride görülen sağlayıcı/model kimlikleri. */ export function collectOptions(
  events: UsageEvent[],
): { providers: string[]; models: string[] } {
  const providers = new Set<string>();
  const models = new Set<string>();
  for (const e of events) {
    if (e.provider) providers.add(e.provider);
    if (e.model) models.add(e.model);
  }
  const byName = (a: string, b: string) => a.localeCompare(b);
  return { providers: [...providers].sort(byName), models: [...models].sort(byName) };
}

/** Gün etiketi — yerel kısa tarih (bu yıl ise yıl gösterilmez). */
export function formatDayLabel(timestamp: number, locale: string, now = Date.now()): string {
  const sameYear = new Date(timestamp).getFullYear() === new Date(now).getFullYear();
  try {
    return new Intl.DateTimeFormat(locale, {
      day: 'numeric',
      month: 'short',
      ...(sameYear ? {} : { year: 'numeric' }),
    }).format(new Date(timestamp));
  } catch {
    return dayKey(timestamp);
  }
}

/** Özet (toplam) değerleri + tablo satırları. */
export const computeMetrics = (events: UsageEvent[]) => {
  const totalCost = events.reduce((sum, event) => sum + event.costUsd, 0);
  const totalTokens = events.reduce(
    (sum, event) => sum + event.inputTokens + event.outputTokens,
    0,
  );
  const totalSessions = new Set(events.map((e) => e.sessionId)).size;
  const totalRequests = events.length;

  return {
    totalCost,
    totalTokens,
    totalSessions,
    totalRequests,
    cacheSavings: calculateCacheSavings(events),
    avgCostPerSession: totalSessions > 0 ? totalCost / totalSessions : 0,
    byDay: aggregateByDay(events),
    byModel: aggregateByModel(events),
    byProvider: aggregateByProvider(events),
    // C4: ajan bazlı kırılım (koordinatör + worker'lar).
    byAgent: aggregateByAgent(events),
  };
};

export type UsageMetrics = ReturnType<typeof computeMetrics>;
