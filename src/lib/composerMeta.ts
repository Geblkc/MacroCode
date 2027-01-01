/**
 * Composer alt bilgi satırı — bağlam / token / maliyet (saf türetme).
 *
 * Prototip (`design/macrocode-desktop.html` `.composer-meta`) sohbet kutusunun
 * altında tek satır gösterir: `bağlam %18 · 12.4k token · $0.18`.
 *
 * **İkinci bir veri kaynağı yoktur**: değerler doğrudan mevcut türetmelerden
 * gelir —
 * - bağlam: `engine/contextUsage.ts` (`useSessionInsights().context`)
 * - token/maliyet: `sessionInsights.collectModelUsage` toplamları
 *   (fiyat çözümlemesi `pricing.costForTokens` ile yapılır)
 *
 * Bu modül React/store bağımlılığı taşımaz ve **biçimlendirme yapmaz**: yalnız
 * hangi parçanın hangi değerle çizileceğini söyler. Metin `InputBar` içinde
 * i18n anahtarlarıyla üretilir (bkz. `input.metaContext` / `…Tokens` / `…Cost`).
 */
import type { ContextLevel, ContextUsage } from './engine/contextUsage';

/** Oturumdan gelen ham girdiler (hepsi mevcut türetmelerden). */
export interface ComposerMetaInput {
  /** Etkin oturum var mı (yoksa çubuk tümüyle boş). */
  hasSession: boolean;
  /** Oturum toplam token (`insights.totals.tokens.total`). */
  totalTokens: number;
  /** Oturum toplam maliyeti USD (`insights.totals.cost`). */
  cost: number;
  /** Fiyatı bilinmeyen model sayısı — maliyet "kısmi" işaretlenir. */
  unpricedModels: number;
  /** Bağlam doluluğu (`contextUsage`, oturum yoksa `null`). */
  context: ContextUsage | null;
  /**
   * Oturumdaki toplam dosya değişikliği (`insights.diff`). Eklenen/silinen
   * satır gerçek patch önizlemelerinden toplanır; 0 ise parça çizilmez.
   */
  diff?: { add: number; del: number; files?: number } | null;
  /**
   * Canlı akış hızı (`store/liveUsage`). Akış yoksa `null`/`undefined` —
   * parça hiç çizilmez (statik oturumda hız uydurulmaz).
   */
  live?: LiveSpeedInput | null;
}

/** Anlık token/sn bilgisi (canlı sayaçtan). */
export interface LiveSpeedInput {
  /** Token/sn; `null` = henüz ölçülemedi (akış çok yeni). */
  tokensPerSec: number | null;
  /** Akış sürüyor mu. */
  active: boolean;
  /** Çıktı hâlâ tahmin mi (gerçek usage gelmedi). */
  estimated: boolean;
}

/** Tek bir gösterim parçası. Sıra: değişiklik → bağlam → token → hız → maliyet. */
export type ComposerMetaPart =
  | { kind: 'diff'; add: number; del: number; files: number }
  | { kind: 'context'; percent: number; level: ContextLevel; estimated: boolean }
  | { kind: 'tokens'; tokens: number }
  | { kind: 'speed'; tokensPerSec: number; estimated: boolean; active: boolean }
  | { kind: 'cost'; cost: number; partial: boolean };

/** Negatif/NaN değerleri 0'a çeker (bozuk store verisi çubuk bozmasın). */
function safe(n: number): number {
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * Composer alt satırında gösterilecek parçaları üretir.
 *
 * Kurallar (prototip + "sahte veri yok" ilkesi):
 * 1. Oturum yoksa **hiçbir** parça üretilmez.
 * 2. Bağlam parçası yalnız penceresi bilinen bir modelde ve yüzde > 0 iken
 *    çizilir; `estimated` bayrağı "yaklaşık" ipucu için taşınır.
 * 3. Token parçası: gerçek oturum toplamı; henüz usage yoksa bağlam tahmini
 *    (`context.used`) kullanılır. İkisi de 0 ise parça atlanır.
 * 4. Hız parçası yalnız canlı akış sırasında (ölçülmüş bir tok/s değeri
 *    varken) çizilir; akış yokken/ölçüm yokken hiç görünmez.
 * 5. Maliyet parçası yalnız fiyatı bilinen kullanım varsa (cost > 0) çizilir;
 *    `partial` ise bazı modellerin fiyatı yoktur (ipucu metni).
 */
export function composerMetaParts(input: ComposerMetaInput): ComposerMetaPart[] {
  if (!input.hasSession) return [];

  const parts: ComposerMetaPart[] = [];
  const ctx = input.context;

  // Değişiklik özeti (sol taraf): gerçek patch toplamı varsa çizilir.
  const diffAdd = safe(input.diff?.add ?? 0);
  const diffDel = safe(input.diff?.del ?? 0);
  if (diffAdd > 0 || diffDel > 0) {
    parts.push({
      kind: 'diff',
      add: diffAdd,
      del: diffDel,
      files: safe(input.diff?.files ?? 0),
    });
  }

  if (ctx && ctx.window > 0) {
    const percent = Math.min(100, Math.max(0, Math.round(safe(ctx.percent))));
    if (percent > 0) {
      parts.push({ kind: 'context', percent, level: ctx.level, estimated: ctx.estimated });
    }
  }

  const totalTokens = safe(input.totalTokens);
  const tokens = totalTokens > 0 ? totalTokens : safe(ctx?.used ?? 0);
  if (tokens > 0) parts.push({ kind: 'tokens', tokens });

  // Canlı hız yalnız akış sürerken (ya da ölçülmüş son değer varken) çizilir;
  // 0/NaN ya da henüz ölçülememiş (`null`) değer gösterilmez.
  const live = input.live;
  if (live) {
    const speed = safe(live.tokensPerSec ?? 0);
    if (live.tokensPerSec !== null && speed > 0) {
      parts.push({
        kind: 'speed',
        tokensPerSec: speed,
        estimated: live.estimated,
        active: live.active,
      });
    }
  }

  const cost = safe(input.cost);
  if (cost > 0) {
    parts.push({ kind: 'cost', cost, partial: safe(input.unpricedModels) > 0 });
  }

  return parts;
}
