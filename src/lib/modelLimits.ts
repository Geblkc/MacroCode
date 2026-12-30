/**
 * Model limitleri — tek çözümleme noktası.
 *
 * Öncelik sırası:
 *   1. Açık değer (CLI/env/config veya kullanıcının `maxTokens` girdisi)
 *   2. Kullanıcı model kaydı (`Model.contextWindow` / `Model.maxOutput`)
 *   3. Canlı/model kataloğu değeri
 *   4. Varsayılan
 *
 * Bilinmeyen model varsayılanları **128.000 bağlam / 8.192 çıktı**'dır.
 * Çıktı tavanı artık 16k değil, yalnızca güvenlik amaçlı çok yüksek bir
 * sınırdır (2M); açık kullanıcı değeri sessizce kırpılmaz.
 */

/** Bilinmeyen model için bağlam penceresi. */
export const DEFAULT_CONTEXT_WINDOW = 128_000;

/** Bilinmeyen model için azami çıktı token'ı. */
export const DEFAULT_MAX_OUTPUT_TOKENS = 8_192;

/**
 * Güvenlik tavanı: yalnızca patolojik değerleri (int overflow, yanlış birim)
 * engeller; normal sağlayıcı limitleri (64k–128k) aynen geçer.
 */
export const MAX_OUTPUT_TOKEN_CAP = 2_000_000;

/** Güvenlik tavanına kırpılmış pozitif tamsayı; geçersizse undefined. */
export function positiveInt(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  const n = Math.floor(value);
  return n > 0 ? n : undefined;
}

export interface LimitSources {
  /** CLI/env/config açık bağlam penceresi. */
  explicitContextWindow?: unknown;
  /** CLI/env/config açık çıktı limiti. */
  explicitMaxOutputTokens?: unknown;
  /** Kullanıcı model kaydı bağlam penceresi. */
  modelContextWindow?: unknown;
  /** Kullanıcı model kaydı çıktı limiti. */
  modelMaxOutput?: unknown;
  /** Canlı/model kataloğu bağlam penceresi. */
  catalogContextWindow?: unknown;
  /** Canlı/model kataloğu çıktı limiti. */
  catalogMaxOutput?: unknown;
  /** Bilinen sağlayıcı varsayılanı (çıktı). */
  providerDefaultMaxOutput?: unknown;
}

/** Etkin bağlam penceresi (öncelik: açık → model → katalog → varsayılan). */
export function resolveContextWindow(s: LimitSources): number {
  return (
    positiveInt(s.explicitContextWindow) ??
    positiveInt(s.modelContextWindow) ??
    positiveInt(s.catalogContextWindow) ??
    DEFAULT_CONTEXT_WINDOW
  );
}

/** Etkin azami çıktı token'ı (öncelik: açık → model → katalog → sağlayıcı → varsayılan). */
export function resolveMaxOutputTokens(s: LimitSources): number {
  const value =
    positiveInt(s.explicitMaxOutputTokens) ??
    positiveInt(s.modelMaxOutput) ??
    positiveInt(s.catalogMaxOutput) ??
    positiveInt(s.providerDefaultMaxOutput) ??
    DEFAULT_MAX_OUTPUT_TOKENS;
  return Math.min(value, MAX_OUTPUT_TOKEN_CAP);
}

/**
 * Güvenlik tavanı uygular; geçersiz değer varsayılana düşer.
 * Sağlayıcılar istek gövdesini bu fonksiyonla yazar.
 */
export function capMaxOutputTokens(value: unknown, fallback = DEFAULT_MAX_OUTPUT_TOKENS): number {
  const n = positiveInt(value) ?? positiveInt(fallback) ?? DEFAULT_MAX_OUTPUT_TOKENS;
  return Math.min(n, MAX_OUTPUT_TOKEN_CAP);
}
