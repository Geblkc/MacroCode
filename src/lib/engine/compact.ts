/**
 * Faz 2 — Compaction: bütçe aşıldığında eski mesajları özetle, yenileri koru.
 * Saf fonksiyonlar (LLM çağrısı `summarize` enjeksiyonuyla gelir).
 */
import type { Message } from '../../types';
import type { AgentHistoryItem } from './agent';
import { t } from '../i18n/core';
import {
  approxHistoryTokens,
  approxMessageTokens,
  CONTEXT_COMPACT_RATIO,
  type TokenCountable,
} from './tokens';

/**
 * Elle özetlemenin neden yapılmadığı (kullanıcıya **sebep** göstermek için).
 *
 * `below-threshold` = bağlam eşiğin altında (bilgi), `nothing-to-drop` =
 * bölünecek eski mesaj yok (tek büyük mesaj), `empty-summary` = özetleyici boş
 * döndü (hata). Üçü aynı metne düşerse kullanıcı ne olduğunu anlayamıyordu.
 */
export type CompactReason = 'ok' | 'below-threshold' | 'nothing-to-drop' | 'empty-summary';

/** Özetleme sonucu: sebep + öncesi/sonrası token ölçümü. */
export interface CompactOutcome {
  messages: Message[];
  dropped: number;
  kept: number;
  reason: CompactReason;
  /** Öncesi yaklaşık bağlam token'ı. */
  beforeTokens: number;
  /** Sonrası yaklaşık bağlam token'ı (başarısızsa `beforeTokens`). */
  afterTokens: number;
  /**
   * Başarılıysa üretilen özet mesajının id'si (`reason === 'ok'`).
   * Çağıran taraf compaction hafızasının `coveredIds` listesine bunu da ekler;
   * aksi hâlde kalıcı `/compact` sonrası özet mesajı hem hafızadan hem
   * oturumdan gelip **iki kez** görünür.
   */
  summaryId?: string;
}

export interface CompactOptions {
  /**
   * Eşiği yok say (`/compact force`). Kullanıcı bağlam küçük olsa da
   * özetlemek isteyebilir; bölünecek mesaj yoksa yine özetlenmez.
   */
  force?: boolean;
  /** Korunacak kuyruk oranı (varsayılan 0.5). */
  keepRatio?: number;
  /**
   * Faz D: son API isteğinin gerçek bağlam token'ı. Verilirse eşik kararı
   * tahmin ile gerçeğin büyüğüne göre verilir (gösterge ve `/compact`
   * ölçümüyle aynı kaynak).
   */
  actualTokens?: number | null;
  /** Testte sabit tarih için. */
  nowTs?: number;
}

/**
 * Otomatik compaction'ın pencere doluluğu eşiği.
 * `compactionLimitFor()` bu orandan türetilir; gösterge ve davranış aynı
 * kaynağı kullanır (önceden %60 bütçe × %75 = pencere %45'iydi).
 */
export const COMPACTION_THRESHOLD = CONTEXT_COMPACT_RATIO;

/** Özet mesajı içeriği en fazla bu kadar (döngüsel compaction önlemi). */
export const SUMMARY_MAX_CHARS = 2000;

/** Özetleyiciye verilen transcript en fazla bu kadar (kırpılmış). */
export const TRANSCRIPT_MAX_CHARS = 12_000;

export interface CompactInput<T extends AgentHistoryItem = AgentHistoryItem> {
  history: T[];
  /** `compactionLimitFor()` çıktısı (aşılınca özet başlar). */
  budget: number;
  summarize: (transcript: string) => Promise<string>;
  /**
   * Faz D: son API isteğinin gerçek bağlam token'ı (`lastRequestTokens`).
   * Verilirse `shouldCompact` tahminle **gerçeğin büyüğünü** kullanır.
   */
  actualTokens?: number | null;
  /** Testte sabit tarih için. */
  nowTs?: number;
}

/**
 * Geçmiş, verilen compaction limitini aşıyor mu?
 * Limit zaten `compactionLimitFor()` tarafından pencere yüzdesinden
 * hesaplanır; burada ikinci kez eşikle çarpılmaz.
 *
 * **`actualTokens` (Faz D):** son API isteğinin GERÇEK bağlam boyutu
 * (`Message.lastRequest` → `contextUsage.lastRequestTokens`). chars/4 tahmini
 * gerçek tokenizer'dan sapabildiği için yalnız tahmine dayanan karar ya
 * gereksiz erken (bilgi kaybı) ya da gereksiz geç (400/limit hatası)
 * compaction yapıyordu. Gösterge (`contextUsage`) ve `/compact` ölçümü
 * (`compactMeasure`) zaten `max(gerçek, yaklaşık)` kullanıyor; compaction
 * kararı da aynı kaynağı kullanır → üç yol çelişmez.
 *
 * `null`/`undefined`/0 → gerçek veri yok, eski davranış (yalnız tahmin).
 */
export function shouldCompact(
  history: TokenCountable[],
  limit: number,
  actualTokens?: number | null,
): boolean {
  if (history.length === 0 || limit <= 0) return false;
  const approx = approxHistoryTokens(history);
  const used = actualTokens && actualTokens > 0 ? Math.max(actualTokens, approx) : approx;
  return used > limit;
}

/**
 * Compaction noktası: sondan `keepTokens` kadar tut, tool çiftini koparma.
 * Son mesaj her zaman korunur. Drop boşsa compaction anlamsızdır.
 */
export function splitAtCompactionPoint<
  T extends TokenCountable & {
    role: string;
    toolCallId?: string;
    toolCalls?: Array<{ id: string; name: string; args: Record<string, unknown> }>;
  },
>(h: T[], keepTokens: number): { keep: T[]; drop: T[] } {
  if (h.length === 0) return { keep: [], drop: [] };
  let total = 0;
  let start = h.length - 1;
  // Son mesaj daima keep'te.
  for (let i = h.length - 1; i >= 0; i--) {
    total += approxMessageTokens(h[i]);
    start = i;
    if (total >= keepTokens && i > 0) {
      start = i;
      break;
    }
    if (i === 0) {
      start = 0;
      break;
    }
  }
  let keep = h.slice(start);
  let drop = h.slice(0, start);
  // Tool çifti kopmasın: keep'in başı tool sonucuysa, eşleşen assistant'ı da al.
  if (keep.length > 0 && drop.length > 0) {
    const first = keep[0];
    if ((first.role === 'tool' || first.role === 'system') && first.toolCallId) {
      const prev = drop[drop.length - 1];
      if (prev.role === 'assistant' && prev.toolCalls?.some((c) => c.id === first.toolCallId)) {
        keep = [prev, ...keep];
        drop = drop.slice(0, -1);
      }
    }
  }
  // Drop boşsa compaction anlamsız (tek dev mesaj) — olduğu gibi bırak.
  if (drop.length === 0) return { keep: [...h], drop: [] };
  return { keep, drop };
}

function formatDropped(m: AgentHistoryItem): string {
  const head = `[${m.role}] ${(m.content ?? '').slice(0, 200)}`;
  if (!m.toolCalls?.length) return head;
  const calls = m.toolCalls
    .map((c) => `tool ▸ ${c.name} ${JSON.stringify(c.args ?? {}).slice(0, 200)}`)
    .join('\n');
  return `${head}\n${calls}`;
}

export function buildTranscript(history: AgentHistoryItem[]): string {
  const full = history.map(formatDropped).join('\n');
  if (full.length <= TRANSCRIPT_MAX_CHARS) return full;
  return `${full.slice(0, TRANSCRIPT_MAX_CHARS)}\n…[transcript kesildi]`;
}

export function buildSummaryContent(summary: string, nowTs: number): string {
  const d = new Date(nowTs);
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return `${t('agent.summaryPrefix', { date: stamp })} ${summary.slice(0, SUMMARY_MAX_CHARS)}`;
}

/**
 * Geçmişi özetle: eski mesajlar özet + son mesajlar korunur.
 * Eşik altındaysa (veya drop boşsa) geçmiş aynen döner.
 */
export async function compactHistory<T extends AgentHistoryItem>(
  input: CompactInput<T>,
): Promise<T[]> {
  const { history, budget, summarize, actualTokens, nowTs = Date.now() } = input;
  if (!shouldCompact(history, budget, actualTokens)) return history;
  // keep: bütçenin ~%50'si (özet + yanıt payı korunur).
  const { keep, drop } = splitAtCompactionPoint(history, Math.floor(budget * 0.5));
  if (drop.length === 0) return history;
  const summary = (await summarize(buildTranscript(drop))).trim();
  if (!summary) return history;
  const summaryMsg = {
    role: 'system',
    content: buildSummaryContent(summary, nowTs),
  } as T;
  return [summaryMsg, ...keep];
}

/** `Message` → `AgentHistoryItem` (compaction'a verilecek geçmiş). */
export function toCompactHistory(messages: Message[]): AgentHistoryItem[] {
  return messages.map((m) => ({
    role: m.role === 'system' && m.toolCallId ? 'tool' : m.role,
    content: m.content,
    ...(m.images?.length ? { images: [...m.images] } : {}),
    ...(m.toolCalls?.length ? { toolCalls: m.toolCalls.map((c) => ({ ...c })) } : {}),
    ...(m.toolCallId ? { toolCallId: m.toolCallId, toolName: m.toolName } : {}),
    ...(m.isError !== undefined ? { isError: m.isError } : {}),
  }));
}

/**
 * Kalıcı `/compact`: Message dizisini özetle (özet başa eklenir, yeniler korunur).
 *
 * `reason` sayesinde çağıran taraf **neden** özetlenmediğini ayırt edebilir
 * (eşik altı mı, bölünecek mesaj yok mu, özetleyici boş mu döndü).
 */
export async function compactSessionMessagesDetailed(
  messages: Message[],
  budget: number,
  summarize: (transcript: string) => Promise<string>,
  opts: CompactOptions = {},
): Promise<CompactOutcome> {
  const { force = false, keepRatio = 0.5, actualTokens = null, nowTs = Date.now() } = opts;
  const history = toCompactHistory(messages);
  const beforeTokens = approxHistoryTokens(history);
  const noop = (reason: CompactReason): CompactOutcome => ({
    messages,
    dropped: 0,
    kept: messages.length,
    reason,
    beforeTokens,
    afterTokens: beforeTokens,
  });

  // `force` yalnız eşiği atlar; bölünecek mesaj yoksa özetleme yine anlamsızdır.
  if (!force && !shouldCompact(history, budget, actualTokens)) return noop('below-threshold');
  /**
   * Korunacak kuyruk hedefi: bütçe geçmişten büyükse bütçeyi değil **geçmişi**
   * ölçek alır. Aksi hâlde `/compact force` (eşik altı, bütçe >> geçmiş) her
   * mesajı "keep" sayardı → hiçbir şey özetlenmezdi.
   */
  const keepTarget = Math.floor(Math.min(budget, beforeTokens) * keepRatio);
  const { keep, drop } = splitAtCompactionPoint(history, keepTarget);
  if (drop.length === 0) return noop('nothing-to-drop');
  const summary = (await summarize(buildTranscript(drop))).trim();
  if (!summary) return noop('empty-summary');
  const keptCount = keep.length;
  // Orijinal id/timestamp'leri koru: sondan keptCount mesaj aynen alınır.
  // (keep ile tail aynı uzunluktadır; tool çifti düzeltmesi ±1 oynayabilir,
  //  tail yine de kronolojik son mesajlardır.)
  const tail = messages.slice(messages.length - keptCount);
  const summaryMsg: Message = {
    id: `summary-${nowTs}`,
    role: 'system',
    content: buildSummaryContent(summary, nowTs),
    timestamp: nowTs,
  };
  const next = [summaryMsg, ...tail];
  return {
    messages: next,
    dropped: messages.length - tail.length,
    kept: tail.length,
    reason: 'ok',
    beforeTokens,
    afterTokens: approxHistoryTokens(toCompactHistory(next)),
    summaryId: summaryMsg.id,
  };
}

/** Geriye dönük uyumlu sarmalayıcı (özet + sayımlar). */
export async function compactSessionMessages(
  messages: Message[],
  budget: number,
  summarize: (transcript: string) => Promise<string>,
  nowTs: number = Date.now(),
): Promise<{ messages: Message[]; dropped: number; kept: number }> {
  const {
    messages: next,
    dropped,
    kept,
  } = await compactSessionMessagesDetailed(messages, budget, summarize, { nowTs });
  return { messages: next, dropped, kept };
}
