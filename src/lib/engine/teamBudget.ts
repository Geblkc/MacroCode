/**
 * P1 — takım bütçe tavanları (token + USD).
 *
 * Neden: çok-sağlayıcılı takım koşusu paralel worker'larla tek turda
 * beklenmedik maliyet üretebilir. Kullanıcı koşu başına token ve/veya USD
 * tavanı verir; lead ve tüm worker'lar **aynı** sayacı paylaşır. Tavan
 * aşıldığında yeni tur/araç çağrısı yapılmaz, modele durum dürüstçe bildirilir.
 *
 * Saf modül: React/store bağımlılığı yok. `0`/negatif/geçersiz sınır = kapalı.
 */
import type { UsageLike } from './types';

export interface TeamBudgetLimits {
  /** Toplam token tavanı (input + output + reasoning). 0/undefined = sınırsız. */
  maxTokens?: number;
  /** Toplam tahmini USD tavanı. 0/undefined = sınırsız. */
  maxCostUsd?: number;
}

export interface TeamBudgetSnapshot {
  tokens: number;
  costUsd: number;
  maxTokens?: number;
  maxCostUsd?: number;
  /** Hangisi aşıldı (yoksa null). */
  exceeded: null | 'tokens' | 'cost';
}

export interface TeamBudgetTracker {
  add(tokens: number, costUsd: number): TeamBudgetSnapshot;
  snapshot(): TeamBudgetSnapshot;
}

const MAX_TOKEN_LIMIT = 1_000_000_000;
const MAX_COST_LIMIT = 10_000;

function boundedLimit(
  raw: unknown,
  max: number,
  opts: { integer?: boolean } = {},
): number | undefined {
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  const clamped = Math.min(max, n);
  return opts.integer ? Math.max(1, Math.round(clamped)) : clamped;
}

/** Ayar/JSON girdisinden güvenli tavanları üretir. */
export function normalizeTeamBudgetLimits(raw: unknown): TeamBudgetLimits {
  if (!raw || typeof raw !== 'object') return {};
  const r = raw as Record<string, unknown>;
  const maxTokens = boundedLimit(r.maxTokens ?? r.teamBudgetTokens, MAX_TOKEN_LIMIT, {
    integer: true,
  });
  const maxCostUsd = boundedLimit(r.maxCostUsd ?? r.teamBudgetUsd, MAX_COST_LIMIT);
  return {
    ...(maxTokens !== undefined ? { maxTokens } : {}),
    ...(maxCostUsd !== undefined ? { maxCostUsd } : {}),
  };
}

/** Bir usage kaydının toplam token sayısı (input + output + reasoning). */
export function usageTokens(usage: UsageLike | undefined | null): number {
  if (!usage) return 0;
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);
  return n(usage.input) + n(usage.output) + n(usage.reasoning);
}

export function createTeamBudgetTracker(limits: TeamBudgetLimits = {}): TeamBudgetTracker {
  const maxTokens = boundedLimit(limits.maxTokens, MAX_TOKEN_LIMIT, { integer: true });
  const maxCostUsd = boundedLimit(limits.maxCostUsd, MAX_COST_LIMIT);
  let tokens = 0;
  let costUsd = 0;
  const snapshot = (): TeamBudgetSnapshot => {
    const exceeded: TeamBudgetSnapshot['exceeded'] =
      maxTokens !== undefined && tokens >= maxTokens
        ? 'tokens'
        : maxCostUsd !== undefined && costUsd >= maxCostUsd
          ? 'cost'
          : null;
    return {
      tokens,
      costUsd,
      ...(maxTokens !== undefined ? { maxTokens } : {}),
      ...(maxCostUsd !== undefined ? { maxCostUsd } : {}),
      exceeded,
    };
  };
  return {
    add(deltaTokens, deltaCostUsd) {
      if (Number.isFinite(deltaTokens) && deltaTokens > 0) tokens += deltaTokens;
      if (Number.isFinite(deltaCostUsd) && deltaCostUsd > 0) costUsd += deltaCostUsd;
      return snapshot();
    },
    snapshot,
  };
}

/** Modele/tool sonucuna dönen kısa, dürüst bütçe aşımı metni. */
export function teamBudgetExceededText(snapshot: TeamBudgetSnapshot): string {
  if (snapshot.exceeded === 'tokens') {
    return (
      `✗ team budget exceeded (tokens ${snapshot.tokens}/${snapshot.maxTokens ?? '?'}) — ` +
      'no further turns or tasks were run'
    );
  }
  return (
    `✗ team budget exceeded (cost $${snapshot.costUsd.toFixed(4)}/$${(snapshot.maxCostUsd ?? 0).toFixed(2)}) — ` +
    'no further turns or tasks were run'
  );
}
