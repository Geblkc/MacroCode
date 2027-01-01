/**
 * Canlı token hızı (tok/s) ölçüm çekirdeği — saf, React/store bağımsız.
 *
 * Neden tahmin + mutabakat?
 * Sağlayıcıların çoğu `usage` alanını akışın **sonunda** döndürür
 * (OpenAI-uyumlu son chunk, Gemini son `usageMetadata`, Ollama son satır).
 * Anthropic `message_start`'ta girdiyi hemen verir ama çıktıyı
 * `message_delta`'da (son) verir. Bu yüzden akış sırasında gösterilecek
 * sayılar:
 *
 * - **çıktı**: gelen metin/reasoning deltalarından `approxTextTokens`
 *   (chars/4) ile tahmin edilir; gerçek `usage` gelince **mutabakat** yapılır
 *   (`estimated` false'a döner).
 * - **girdi**: son isteğin gerçek `input` token'ı tohum olarak verilir; yoksa
 *   0 kalır. Gerçek usage gelince tazelenir.
 * - **tok/s**: son `windowMs` (varsayılan 2 sn) içindeki örneklerin ağırlıklı
 *   ortalaması. İlk `minElapsedMs` boyunca `null` döner (tek örnekten hız
 *   uydurmamak için).
 *
 * Bu modül yalnız **veri** üretir; yayın sıklığı (throttle), oturum izolasyonu
 * ve store yazımı `store/liveUsage.ts`'in işidir.
 */
import { approxTextTokens } from './engine/tokens';

/** Kayan pencere (ms): tok/s son bu süre içindeki örneklerden hesaplanır. */
export const LIVE_WINDOW_MS = 2000;
/** İlk hız değeri için asgari geçen süre (ms). Altında `tokensPerSec: null`. */
export const LIVE_MIN_ELAPSED_MS = 400;

export interface LiveUsageSnapshot {
  /** Girdi token (gerçek usage ya da tohum; bilinmiyorsa 0). */
  input: number;
  /** Üretilen token: metin + reasoning (tahmin ya da gerçek). */
  output: number;
  /**
   * Anlık üretim hızı (token/sn). `null` = henüz ölçülemedi (çok erken),
   * `0` = üretim durdu (pencere boşaldı) ya da akış bitti.
   */
  tokensPerSec: number | null;
  /** `output` hâlâ tahmin mi (gerçek usage gelmedi). */
  estimated: boolean;
  /** En az bir gerçek usage ile mutabakat yapıldı mı. */
  reconciled: boolean;
}

export interface LiveUsageInput {
  input?: number;
  output?: number;
  reasoning?: number;
}

export interface LiveMeterOptions {
  /** Saat (testlerde enjekte edilir). Varsayılan: monotonik `performance.now`. */
  now?: () => number;
  /** Kayan pencere (ms). */
  windowMs?: number;
  /** İlk hız değeri için asgari geçen süre (ms). */
  minElapsedMs?: number;
  /** Başlangıç girdi tohumu (son isteğin gerçek input token'ı). */
  inputSeed?: number;
}

export interface LiveMeter {
  /** Gelen metin deltası (token tahmini chars/4 ile). */
  pushText(delta: string): void;
  /** Gelen reasoning deltası (üretilen token sayılır). */
  pushReasoning(delta: string): void;
  /** Gerçek usage geldiğinde mutabakat (event'ler kümülatiftir → max). */
  reconcile(usage: LiveUsageInput): void;
  /** Şu anki görüntü. */
  snapshot(): LiveUsageSnapshot;
  /** Akış bitti: son hız dondurulur, sonraki deltalar yok sayılır. */
  finish(): void;
  /** Yeni tur / retry: tahminler sıfırlanır (girdi tohumu korunur). */
  reset(inputSeed?: number): void;
  /** Test/teşhis: toplam tahmini çıktı. */
  readonly outputEstimate: number;
}

function defaultNow(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

interface Sample {
  t: number;
  tokens: number;
}

/** Negatif/NaN'i 0'a çeker. */
function safeCount(v: number | undefined): number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;
}

export function createLiveMeter(opts: LiveMeterOptions = {}): LiveMeter {
  const now = opts.now ?? defaultNow;
  const windowMs = Math.max(100, opts.windowMs ?? LIVE_WINDOW_MS);
  const minElapsedMs = Math.max(0, opts.minElapsedMs ?? LIVE_MIN_ELAPSED_MS);

  let samples: Sample[] = [];
  /** chars/4 tahmini (kümülatif). */
  let outputEstimate = 0;
  /** Sağlayıcının bildirdiği gerçek çıktı (kümülatif, metin+reasoning). */
  let realOutput = 0;
  let realInput = safeCount(opts.inputSeed);
  let outputReconciled = false;
  /** İlk örnek zamanı; `null` = henüz örnek yok (0 geçerli bir saattir). */
  let firstSampleAt: number | null = null;
  let finished = false;
  let frozenRate: number | null = null;

  const prune = (at: number) => {
    const from = at - windowMs;
    if (samples.length > 0 && samples[0].t < from) {
      samples = samples.filter((s) => s.t >= from);
    }
  };

  /** Kayan pencere ortalaması; ölçülemeyecek kadar erkense `null`. */
  const rateAt = (at: number): number | null => {
    if (finished) return frozenRate ?? 0;
    if (firstSampleAt === null) return null;
    const elapsed = at - firstSampleAt;
    if (elapsed < minElapsedMs) return null;
    prune(at);
    const from = Math.max(firstSampleAt, at - windowMs);
    const covered = at - from;
    if (covered <= 0) return null;
    let tokens = 0;
    for (const s of samples) tokens += s.tokens;
    if (tokens <= 0) return 0;
    const value = (tokens * 1000) / covered;
    return Number.isFinite(value) && value > 0 ? value : 0;
  };

  const push = (delta: string) => {
    if (finished || !delta) return;
    const tokens = approxTextTokens(delta);
    if (tokens <= 0) return;
    const at = now();
    outputEstimate += tokens;
    samples.push({ t: at, tokens });
    if (firstSampleAt === null) firstSampleAt = at;
    prune(at);
  };

  return {
    pushText: push,
    pushReasoning: push,

    reconcile(usage) {
      const input = safeCount(usage.input);
      const out = safeCount(usage.output) + safeCount(usage.reasoning);
      if (input > 0) realInput = Math.max(realInput, input);
      if (out > 0) {
        realOutput = Math.max(realOutput, out);
        outputReconciled = true;
      }
    },

    snapshot() {
      const at = now();
      const tokensPerSec = rateAt(at);
      return {
        input: realInput,
        output: outputReconciled ? Math.max(realOutput, 0) : outputEstimate,
        tokensPerSec,
        estimated: !outputReconciled,
        reconciled: outputReconciled || realInput > 0,
      };
    },

    finish() {
      if (finished) return;
      frozenRate = rateAt(now());
      finished = true;
    },

    reset(inputSeed) {
      samples = [];
      outputEstimate = 0;
      realOutput = 0;
      outputReconciled = false;
      firstSampleAt = null;
      finished = false;
      frozenRate = null;
      if (inputSeed !== undefined) realInput = safeCount(inputSeed);
    },

    get outputEstimate() {
      return outputEstimate;
    },
  };
}

/**
 * Yeni istek için girdi tohumu: son gerçek isteğin `lastRequest.input` değeri.
 *
 * Akış başlarken `usage` henüz gelmediği için gösterilecek girdi bu tohumdan
 * gelir (gerçek usage gelince mutabakatla tazelenir). Bulunamazsa 0.
 */
export function inputSeedOf(
  messages: ReadonlyArray<{ lastRequest?: { input?: number; output?: number } }>,
): number {
  for (let i = messages.length - 1; i >= 0; i--) {
    const lr = messages[i].lastRequest;
    if (!lr) continue;
    const input = safeCount(lr.input);
    if (input > 0) return input;
  }
  return 0;
}

/**
 * Tamamlanmış üretim hızı (tok/s) — tur altlığı / istatistik için.
 *
 * `outputTokens` üretilen token (reasoning dahil), `durationMs` ilk üretimden
 * son üretime geçen süre ya da tur süresi. Geçersiz girdide `null`.
 */
export function averageTokensPerSec(outputTokens: number, durationMs: number): number | null {
  if (!Number.isFinite(outputTokens) || outputTokens <= 0) return null;
  if (!Number.isFinite(durationMs) || durationMs <= 0) return null;
  const value = (outputTokens * 1000) / durationMs;
  return Number.isFinite(value) && value > 0 ? value : null;
}

/**
 * Tok/s biçimlendirmesi (birim taşımaz — i18n `{speed}` yer tutucusuna girer).
 * 10 altı tek ondalık, üstü tam sayı.
 */
export function formatTokensPerSec(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0';
  if (value < 10) return value.toFixed(1).replace(/\.0$/, '');
  return String(Math.round(value));
}
