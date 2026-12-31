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
  /** Girdi + çıktı token (mevcut toplam tanımı korunur). */
  tokens: number;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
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
  reasoningTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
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
    bucket.reasoningTokens += e.reasoningTokens || 0;
    bucket.cacheReadTokens += e.cacheReadTokens || 0;
    bucket.cacheWriteTokens += e.cacheWriteTokens || 0;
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
    reasoningTokens: b.reasoningTokens,
    cacheReadTokens: b.cacheReadTokens,
    cacheWriteTokens: b.cacheWriteTokens,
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

/* ══════════════════════════════════════════════════════════════════
   Faz 1–2: bileşim, güvenilirlik, dönem karşılaştırması, eğilim
   ══════════════════════════════════════════════════════════════════ */

/**
 * Token bileşimi — görsel yığılmış çubuk için parçalar.
 *
 * `input` önbellek dışı girdidir (cache okuma/yazma girdinin alt kümesi
 * sayılır); böylece parçalar çubukta çift sayılmaz. `total` görünen tüm
 * parçaların toplamıdır; yüzdeler bu toplama göre 100'e tamamlanır.
 */
export interface TokenComposition {
  /** Önbellek dışı girdi token. */
  input: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
  reasoning: number;
  /** Görünen parçaların toplamı (input + cacheRead + cacheWrite + output + reasoning). */
  total: number;
}

export function tokenComposition(events: UsageEvent[]): TokenComposition {
  let input = 0;
  let cacheRead = 0;
  let cacheWrite = 0;
  let output = 0;
  let reasoning = 0;
  for (const e of events) {
    const cachedRead = Math.max(0, e.cacheReadTokens || 0);
    const cachedWrite = Math.max(0, e.cacheWriteTokens || 0);
    input += Math.max(0, (e.inputTokens || 0) - cachedRead - cachedWrite);
    cacheRead += cachedRead;
    cacheWrite += cachedWrite;
    output += Math.max(0, e.outputTokens || 0);
    reasoning += Math.max(0, e.reasoningTokens || 0);
  }
  return {
    input,
    cacheRead,
    cacheWrite,
    output,
    reasoning,
    total: input + cacheRead + cacheWrite + output + reasoning,
  };
}

/** Yeni `UsageDayRow` — olay olmayan günler için sıfır satırı. */
function emptyDayRow(timestamp: number, day: string): UsageDayRow {
  return {
    day,
    timestamp,
    cost: 0,
    tokens: 0,
    inputTokens: 0,
    outputTokens: 0,
    reasoningTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    requests: 0,
    sessions: 0,
  };
}

/**
 * Eğilim şeridi için eksiksiz gün serisi (eskiden yeniye).
 *
 * Aralıktaki olayı olmayan günler sıfır satırla doldurulur; böylece grafikte
 * boşluklar görünür ve 7/30/90 gün aynı genişlikte okunur.
 */
export function fillDailySeries(
  rows: UsageDayRow[],
  days: number,
  now = Date.now(),
): UsageDayRow[] {
  const byDay = new Map(rows.map((r) => [r.day, r]));
  const base = new Date(now);
  base.setHours(0, 0, 0, 0);
  const span = Math.max(1, Math.floor(days));
  const out: UsageDayRow[] = [];
  for (let i = span - 1; i >= 0; i--) {
    const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() - i);
    const key = dayKey(d.getTime());
    out.push(byDay.get(key) ?? emptyDayRow(d.getTime(), key));
  }
  return out;
}

/** Olay durumlarından ölçülebilir olanlar (bilinmeyen durumlar dışarıda). */
const KNOWN_STATUSES: ReadonlySet<string> = new Set([
  'ok',
  'error',
  'rate_limited',
  'timeout',
  'cancelled',
]);

function mean(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

/** En yakın sıra yüzdesi (nearest-rank); boş dizide 0. */
function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

/** Güvenilirlik + gecikme özeti (tek grup). */
export interface UsageReliability {
  /** Durumu bilinen olay sayısı (ölçülen). */
  measured: number;
  ok: number;
  error: number;
  rateLimited: number;
  timeout: number;
  cancelled: number;
  /** (error + rate_limited + timeout) / measured — iptal hata sayılmaz. */
  failureRate: number;
  avgLatencyMs: number;
  p50LatencyMs: number;
  p95LatencyMs: number;
  avgTtftMs: number;
  p50TtftMs: number;
  p95TtftMs: number;
}

/**
 * Güvenilirlik ve gecikme metrikleri.
 *
 * Yalnız bilinen `status` değerleri `measured`'a girer; eski/bozuk kayıtlar
 * `ok` sayılmaz. Gecikme yüzdelikleri yalnız pozitif örneklerden hesaplanır
 * (0 = ölçülmemiş).
 */
export function aggregateReliability(events: UsageEvent[]): UsageReliability {
  let measured = 0;
  let ok = 0;
  let error = 0;
  let rateLimited = 0;
  let timeout = 0;
  let cancelled = 0;
  const latencies: number[] = [];
  const ttfts: number[] = [];
  for (const e of events) {
    if (KNOWN_STATUSES.has(e.status)) {
      measured++;
      if (e.status === 'ok') ok++;
      else if (e.status === 'error') error++;
      else if (e.status === 'rate_limited') rateLimited++;
      else if (e.status === 'timeout') timeout++;
      else if (e.status === 'cancelled') cancelled++;
    }
    if (e.latencyMs > 0) latencies.push(e.latencyMs);
    if (e.ttftMs > 0) ttfts.push(e.ttftMs);
  }
  latencies.sort((a, b) => a - b);
  ttfts.sort((a, b) => a - b);
  return {
    measured,
    ok,
    error,
    rateLimited,
    timeout,
    cancelled,
    failureRate: measured > 0 ? (error + rateLimited + timeout) / measured : 0,
    avgLatencyMs: mean(latencies),
    p50LatencyMs: percentile(latencies, 50),
    p95LatencyMs: percentile(latencies, 95),
    avgTtftMs: mean(ttfts),
    p50TtftMs: percentile(ttfts, 50),
    p95TtftMs: percentile(ttfts, 95),
  };
}

/** Güvenilirlik tablosu satırı (model bazlı). */
export interface UsageReliabilityRow extends UsageReliability {
  model: string;
  provider: string;
}

/** Model bazlı güvenilirlik + gecikme kırılımı (ölçülen istek sayısına göre azalan). */
export function reliabilityByModel(events: UsageEvent[]): UsageReliabilityRow[] {
  const grouped = new Map<string, UsageEvent[]>();
  const providers = new Map<string, string>();
  for (const e of events) {
    const key = e.model || 'unknown';
    if (!providers.has(key) && e.provider) providers.set(key, e.provider);
    const list = grouped.get(key);
    if (list) list.push(e);
    else grouped.set(key, [e]);
  }
  return [...grouped.entries()]
    .map(([model, list]) => ({
      model,
      provider: providers.get(model) ?? '',
      ...aggregateReliability(list),
    }))
    .filter((row) => row.measured > 0)
    .sort((a, b) => b.measured - a.measured || a.model.localeCompare(b.model));
}

/** Mevcut ve önceki dönem pencerelerinin başlangıçları (yerel gün hizalı). */
export interface PeriodBounds {
  /** Mevcut pencerenin ilk günü (epoch ms). */
  currentStart: number;
  /** Önceki pencerenin ilk günü (epoch ms). */
  previousStart: number;
}

/** `days` kadar günün başlangıçları — `filterUsageEvents` ile aynı hizalama. */
export function periodBounds(days: number, now = Date.now()): PeriodBounds {
  const today = startOfLocalDay(now);
  const span = Math.max(1, Math.floor(days));
  const currentStart = today - (span - 1) * 86_400_000;
  const previousStart = currentStart - span * 86_400_000;
  return { currentStart, previousStart };
}

/**
 * Mevcut pencerenin hemen öncesindeki aynı uzunluktaki pencere.
 *
 * `days` yoksa/sıfırsa boş döner (tüm geçmişin "önceki dönem"i yoktur).
 * Sağlayıcı/model filtreleri aynen uygulanır.
 */
export function previousPeriodEvents(
  events: UsageEvent[],
  filter: UsageFilter = {},
  now = Date.now(),
): UsageEvent[] {
  if (!filter.days || filter.days <= 0) return [];
  const { currentStart, previousStart } = periodBounds(filter.days, now);
  return events.filter((e) => {
    if (e.ts < previousStart || e.ts >= currentStart) return false;
    if (filter.provider && e.provider !== filter.provider) return false;
    if (filter.model && e.model !== filter.model) return false;
    return true;
  });
}

/** Dönem karşılaştırması sonucu. */
export interface PeriodDelta {
  /** Oransal değişim (`(current - previous) / previous`). */
  pct: number;
  direction: 'up' | 'down' | 'flat';
}

/** Önceki dönem 0 ise karşılaştırma yapılamaz → `null`. */
export function periodDelta(current: number, previous: number): PeriodDelta | null {
  if (!(previous > 0) || !Number.isFinite(current) || !Number.isFinite(previous)) return null;
  const pct = (current - previous) / previous;
  return { pct, direction: pct > 0 ? 'up' : pct < 0 ? 'down' : 'flat' };
}

/** Tahmini (fiyatı bilinmeyen) maliyet özeti. */
export interface EstimatedSummary {
  /** `estimated` işaretli istek sayısı. */
  count: number;
  /** Bu isteklerin toplam maliyeti (USD). */
  cost: number;
  /** Tüm isteklere oranı (0–1). */
  share: number;
}

/** Fiyatı bilinmeyen/tahmini kayıtların payı — maliyet rakamına güven sinyali. */
export function estimatedSummary(events: UsageEvent[]): EstimatedSummary {
  let count = 0;
  let cost = 0;
  for (const e of events) {
    if (e.estimated) {
      count++;
      cost += e.costUsd || 0;
    }
  }
  return { count, cost, share: events.length > 0 ? count / events.length : 0 };
}

export type UsageSortKey = 'requests' | 'tokens' | 'cost';

/** Kırılım satırlarını sayısal sütuna göre sıralar (kararlı, girişi değiştirmez). */
export function sortUsageRows<T extends Pick<UsageBucket, UsageSortKey>>(
  rows: T[],
  key: UsageSortKey,
  dir: 'asc' | 'desc',
): T[] {
  const sign = dir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => (a[key] - b[key]) * sign);
}

/** Gecikme biçimi: 1000 ms altı "340 ms", üstü "1.2 s"; 0/geçersiz → "—". */
export function formatDurationMs(ms: number): string {
  if (!(ms > 0)) return '—';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}
