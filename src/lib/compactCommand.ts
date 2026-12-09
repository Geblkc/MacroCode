/**
 * `/compact` komutunun **saf** katmanı: argüman ayrıştırma, ölçüm ve çıktı
 * satırları. React/store bağımlılığı yoktur (test edilebilir).
 *
 * Neden ayrı modül? Komut eskiden `App.tsx` içinde tek bir `if` bloğuydu ve
 * kullanıcıya yalnız "bağlam yeterli, özetlenmedi" diyordu — ne kadar dolu
 * olduğu, eşiğin nerede olduğu ve ne yapılabileceği görünmüyordu. Ölçüm ve
 * metin buraya taşındı; `App.tsx` yalnız yan etkileri (LLM çağrısı, store
 * yazımı) yönetir.
 */
import { formatTokenCount } from './commands';
import type { CompactOutcome } from './engine/compact';
import { lastRequestTokens } from './engine/contextUsage';
import {
  approxHistoryTokens,
  compactAtPercent,
  compactionLimitFor,
  windowFor,
} from './engine/tokens';
import { t } from './i18n/core';
import type { CustomModel, Message } from '../types';

/** `/compact` argümanları. */
export interface CompactArgs {
  /**
   * `true` ise eşik yok sayılır: bağlam küçük olsa da özetlenir.
   * (Bölünecek mesaj yoksa motor yine özetlemez — bkz. `nothing-to-drop`.)
   */
  force: boolean;
}

/** Ayrıştırma sonucu; `error` doluysa kullanım satırı gösterilir. */
export interface ParsedCompactArgs extends CompactArgs {
  /** Tanınmayan argüman → komut çalışmaz, kullanım gösterilir. */
  error?: boolean;
}

const FORCE_TOKENS = new Set(['force', '--force', '-f', 'now', 'zorla']);

/**
 * `/compact` gövdesini ayrıştırır (`force`, `--force`, `-f`, `now`, `zorla`).
 * Birden fazla argüman verilebilir; tanınmayan tek bir argüman hatadır
 * (sessizce yok sayılırsa kullanıcı yazım hatasını fark etmez).
 */
export function parseCompactArgs(raw: string): ParsedCompactArgs {
  const tokens = raw
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((x) => x.length > 0);
  if (tokens.length === 0) return { force: false };
  let force = false;
  for (const token of tokens) {
    if (!FORCE_TOKENS.has(token)) return { force: false, error: true };
    force = true;
  }
  return { force };
}

/**
 * Komutun gördüğü bağlam durumu.
 *
 * `used`, yaklaşık geçmiş ile son isteğin gerçek bağlamının **büyüğüdür**:
 * gösterge (`contextUsage`) gerçek kullanımı tercih eder, `/compact` ise
 * gönderilecek tam geçmişi ölçer. İkisinin farklı cevap vermesi ("gösterge
 * %80, compact 'yeterli'") kullanıcıya çelişki olarak yansıyordu.
 */
export interface CompactMeasure {
  /** Etkin bağlam boyutu (token). */
  used: number;
  /** Modelin bağlam penceresi. */
  window: number;
  /** Pencere doluluğu (0–100, kırpılmış). */
  percent: number;
  /** Otomatik compaction eşiği (token). */
  limit: number;
  /** Otomatik compaction eşiği (yüzde). */
  atPercent: number;
  /** Ölçüm gerçek usage değil mi (yaklaşık token tahmini). */
  estimated: boolean;
}

/** Oturumun bağlam durumunu ölçer (göstergeyle aynı kaynaklardan). */
export function compactMeasure(
  messages: Message[],
  model: string,
  customs: CustomModel[] = [],
): CompactMeasure {
  const window = Math.max(0, windowFor(model, customs));
  const approx = approxHistoryTokens(messages);
  const real = lastRequestTokens(messages);
  const used = Math.max(0, approx, real ?? 0);
  const percent = window > 0 ? Math.min(100, Math.round((used / window) * 100)) : 0;
  return {
    used,
    window,
    percent,
    limit: compactionLimitFor(model, customs),
    atPercent: compactAtPercent(model, customs),
    estimated: real === null,
  };
}

/** Eşik altı bilgi satırı: sayı + eşik, böylece "yeterli" öznel kalmaz. */
export function compactNotNeededLine(m: CompactMeasure): string {
  return t('commands.compactNotNeeded', {
    percent: m.percent,
    used: formatTokenCount(m.used),
    window: formatTokenCount(m.window),
    at: m.atPercent,
  });
}

/** "Zorla özetle" ipucu — reddin ardından yapılabilir eylemi gösterir. */
export function compactForceHintLine(): string {
  return t('commands.compactForceHint');
}

/** Bölünecek eski mesaj yok (tek büyük mesaj) — hata değil, bilgi. */
export function compactNothingToDropLine(): string {
  return t('commands.compactNothingToDrop');
}

/** Özetleyici boş döndü — gerçek hata. */
export function compactEmptySummaryLine(): string {
  return t('commands.compactEmptySummary');
}

/** Tur sürerken `/compact` çağrıldı (yarı-akış geçmişi özetlenmez). */
export function compactBusyLine(): string {
  return t('commands.compactBusy');
}

/** Tanınmayan argüman → kullanım. */
export function compactUsageLine(): string {
  return t('commands.compactUnsupportedArg');
}

/** Başarı satırı: önce → sonra token ve tasarruf yüzdesi. */
export function compactDoneLine(o: CompactOutcome): string {
  const saved = o.beforeTokens > 0 ? Math.round((1 - o.afterTokens / o.beforeTokens) * 100) : 0;
  return t('commands.compactDone', {
    dropped: o.dropped,
    kept: o.kept,
    before: formatTokenCount(o.beforeTokens),
    after: formatTokenCount(o.afterTokens),
    saved: Math.max(0, saved),
  });
}
