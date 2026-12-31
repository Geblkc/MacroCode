import type { Model, ThinkingBudgets, ThinkingLevel } from '../../types';
import { THINKING_LEVELS } from '../../types';

export { THINKING_LEVELS };

/**
 * Düşünme düzeyi (thinking level) yardımcıları — pi-coding-agent benzeri
 * kanonik seviye sözlüğü.
 *
 * Tüm UI/oturum/ayar katmanı yalnızca `off | minimal | low | medium | high |
 * xhigh | max` konuşur. Model başına desteklenen küme `thinkingLevelMap` ve
 * katalog `reasoningOptions` verisinden türetilir; sağlayıcıya özel istek
 * alanları burada merkezî olarak üretilir.
 */

export const THINKING_LEVEL_ORDER = THINKING_LEVELS;
export const DEFAULT_THINKING_LEVEL: ThinkingLevel = 'medium';
export const DEFAULT_THINKING_BUDGETS: ThinkingBudgets = {
  minimal: 1024,
  low: 2048,
  medium: 8192,
  high: 16384,
  xhigh: 24576,
  max: 32768,
};

const NON_OFF_LEVELS = THINKING_LEVELS.filter(
  (l): l is Exclude<ThinkingLevel, 'off'> => l !== 'off',
);
const DEFAULT_NON_OFF: ThinkingLevel[] = ['minimal', 'low', 'medium', 'high'];

/** Varsayılan bütçeleri kullanıcı ayarlarıyla birleştirir; geçersizleri atar. */
export function thinkingBudgets(overrides?: Partial<ThinkingBudgets>): ThinkingBudgets {
  const out: ThinkingBudgets = { ...DEFAULT_THINKING_BUDGETS };
  if (!overrides) return out;
  for (const level of NON_OFF_LEVELS) {
    const raw = overrides[level];
    if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
      out[level] = Math.floor(raw);
    }
  }
  return out;
}

/** Kullanıcı girdisi / eski kayıt için kanonik seviyeye normalize eder. */
export function normalizeThinkingLevel(raw: unknown): ThinkingLevel | undefined {
  if (typeof raw !== 'string') return undefined;
  const value = raw.trim().toLowerCase();
  if (!value || value.length > 32) return undefined;
  if (value === 'none') return 'off';
  if (value === 'auto') return undefined;
  return (THINKING_LEVELS as readonly string[]).includes(value)
    ? (value as ThinkingLevel)
    : undefined;
}

/** Seviyeleri kanonik sıraya göre sıralar/tekilleştirir. */
function sortedLevels(levels: readonly ThinkingLevel[]): ThinkingLevel[] {
  const set = new Set(levels);
  return THINKING_LEVELS.filter((l) => set.has(l));
}

function hasOption(model: Model, type: 'effort' | 'toggle' | 'budget_tokens'): boolean {
  return !!model.reasoningOptions?.some((o) => o.type === type);
}

function canonicalEffortValues(model: Model): ThinkingLevel[] {
  const opt = model.reasoningOptions?.find((o) => o.type === 'effort');
  if (!opt || opt.type !== 'effort') return [];
  const out: ThinkingLevel[] = [];
  for (const raw of opt.values) {
    const level = normalizeThinkingLevel(raw);
    if (level && level !== 'off' && !out.includes(level)) out.push(level);
  }
  return sortedLevels(out);
}

/**
 * Model için seçilebilir düşünme düzeyleri (kanonik sırada).
 * - Model bilinmiyorsa güvenli varsayılan: off..high.
 * - Reasoning kapalı / Ollama: yalnız `off`.
 * - Açık `thinkingLevelMap`: string olan seviyeler açık; off..high eksikleri
 *   varsayılan kabul edilir; xhigh/max yalnız açıkça eşlenirse sunulur.
 * - Katalog effort değerleri: yalnız listelenen seviyeler (+ off).
 * - Katalog yalnız toggle: off + medium (açık/kapalı karşılığı).
 */
export function supportedThinkingLevels(model: Model | undefined): ThinkingLevel[] {
  if (!model) return ['off', ...(DEFAULT_NON_OFF as ThinkingLevel[])];
  if (!model.capabilities.reasoning || model.provider === 'ollama') return ['off'];

  const explicit = model.thinkingLevelMap;
  if (explicit) {
    const out: ThinkingLevel[] = ['off'];
    for (const level of NON_OFF_LEVELS) {
      const mapped = explicit[level];
      if (mapped === null) continue;
      if (typeof mapped === 'string') out.push(level);
      else if ((DEFAULT_NON_OFF as string[]).includes(level)) out.push(level);
    }
    return sortedLevels(out);
  }

  const hasEffort = hasOption(model, 'effort');
  const hasToggle = hasOption(model, 'toggle');
  const hasBudget = hasOption(model, 'budget_tokens');

  if (hasEffort) {
    const values = canonicalEffortValues(model);
    if (values.length > 0) return ['off', ...values];
    return ['off', ...(DEFAULT_NON_OFF as ThinkingLevel[])];
  }
  if (hasToggle && !hasBudget) return ['off', 'medium'];
  return ['off', ...(DEFAULT_NON_OFF as ThinkingLevel[])];
}

/** İstenen seviyeyi modelin desteklediği en yakın seviyeye kırpar. */
export function clampThinkingLevel(
  model: Model | undefined,
  requested: string | undefined,
): ThinkingLevel {
  const level = normalizeThinkingLevel(requested) ?? DEFAULT_THINKING_LEVEL;
  if (!model) return level;
  const supported = supportedThinkingLevels(model);
  if (supported.includes(level)) return level;
  if (supported.length === 0) return 'off';
  const targetIdx = THINKING_LEVELS.indexOf(level);
  let best = supported[0];
  let bestDist = Number.POSITIVE_INFINITY;
  let bestIdx = -1;
  for (const cand of supported) {
    const idx = THINKING_LEVELS.indexOf(cand);
    const dist = Math.abs(idx - targetIdx);
    // Eşit uzaklıkta daha yüksek seviye (düşünmeyi kapatmamak) tercih edilir.
    if (dist < bestDist || (dist === bestDist && idx > bestIdx)) {
      best = cand;
      bestDist = dist;
      bestIdx = idx;
    }
  }
  return best;
}

/** Modelin kalıcı ayar anahtarı: `provider/modelId`. */
export function thinkingKey(model: Pick<Model, 'provider' | 'id'>): string {
  return `${model.provider}/${model.id}`;
}

/**
 * Etkin düşünme düzeyi: oturum > model başına varsayılan > global varsayılan,
 * ardından modele göre clamp.
 */
export function resolveThinkingLevel(
  model: Model | undefined,
  sessionLevel: ThinkingLevel | undefined,
  defaults: {
    modelThinkingLevels?: Record<string, ThinkingLevel>;
    defaultThinkingLevel?: ThinkingLevel;
  },
): ThinkingLevel {
  const key = model ? thinkingKey(model) : '';
  const requested =
    sessionLevel ??
    (key ? defaults.modelThinkingLevels?.[key] : undefined) ??
    (model ? defaults.modelThinkingLevels?.[model.id] : undefined) ??
    defaults.defaultThinkingLevel ??
    DEFAULT_THINKING_LEVEL;
  return clampThinkingLevel(model, requested);
}

/** Yeni oturum için başlangıç düzeyi (model varsayılanı > global varsayılan). */
export function defaultThinkingLevelFor(
  model: Model | undefined,
  defaults: {
    modelThinkingLevels?: Record<string, ThinkingLevel>;
    defaultThinkingLevel?: ThinkingLevel;
  },
): ThinkingLevel {
  return resolveThinkingLevel(model, undefined, defaults);
}

/** Seviye için sağlayıcıya yazılacak efor değeri (harita varsa onu kullanır). */
export function providerEffortValue(
  model: Model | undefined,
  level: ThinkingLevel,
): string | undefined {
  if (level === 'off') return undefined;
  const mapped: string | null | undefined = model?.thinkingLevelMap?.[level];
  if (typeof mapped === 'string') return mapped;
  return level;
}

/** Seviye için token bütçesi (model override > global bütçe > varsayılan). */
export function thinkingBudgetFor(
  level: ThinkingLevel,
  budgets?: Partial<ThinkingBudgets>,
  override?: number,
): number | undefined {
  if (level === 'off') return 0;
  if (typeof override === 'number' && Number.isFinite(override) && override > 0) {
    return Math.floor(override);
  }
  const fromSettings = budgets?.[level];
  if (typeof fromSettings === 'number' && Number.isFinite(fromSettings) && fromSettings > 0) {
    return Math.floor(fromSettings);
  }
  return DEFAULT_THINKING_BUDGETS[level];
}

/** `/thinking` ve takma adları (`/effort`, `/efforts`, `/effors`). */
export const THINKING_COMMAND_ALIASES = ['thinking', 'effort', 'efforts', 'effors'] as const;

export interface ThinkingCommand {
  /** Komut adı (takma ad dahil). */
  name: string;
  /** Komuttan sonraki ham argüman (boş olabilir). */
  arg: string;
}

/** Slash komutu düşünme düzeyi komutu mu? Argümanıyla birlikte döner. */
export function parseThinkingCommand(raw: string): ThinkingCommand | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/')) return null;
  const match = /^\/([^\s]+)(?:\s+([\s\S]*))?$/.exec(trimmed);
  if (!match) return null;
  const name = match[1].toLowerCase();
  if (!(THINKING_COMMAND_ALIASES as readonly string[]).includes(name)) return null;
  return { name, arg: (match[2] ?? '').trim() };
}

/** Verilen ham metin düşünme düzeyi komutu mu? */
export function isThinkingCommand(raw: string): boolean {
  return parseThinkingCommand(raw) !== null;
}

export interface ThinkingRequestOptions {
  budgets?: Partial<ThinkingBudgets>;
  /** Model bazlı elle bütçe override'ı (`ModelParams.thinkingBudget`). */
  budgetOverride?: number;
}

export interface ThinkingRequest {
  /** Modele göre kırpılmış nihai seviye. */
  level: ThinkingLevel;
  /** Sağlayıcıya yazılacak efor değeri (seviye off ise yok). */
  effort?: string;
  /** Bütçe tabanlı modeller için token bütçesi (off ise 0). */
  budget?: number;
}

/** Model + istenen seviye için merkezî istek parametreleri. */
export function thinkingRequestFor(
  model: Model | undefined,
  requested: string | undefined,
  opts: ThinkingRequestOptions = {},
): ThinkingRequest {
  const level = clampThinkingLevel(model, requested);
  if (level === 'off') return { level, budget: 0 };
  const effort = providerEffortValue(model, level);
  const budget = thinkingBudgetFor(level, opts.budgets, opts.budgetOverride);
  return { level, ...(effort ? { effort } : {}), ...(budget !== undefined ? { budget } : {}) };
}

// ── Sağlayıcı istek alanları ────────────────────────────────────────────────

export interface OpenAIThinkingFields {
  thinkingBody: Record<string, unknown>;
  effortBody: Record<string, unknown>;
}

/**
 * OpenAI-uyumlu sağlayıcılar için `thinking`/`reasoning_effort` alanları.
 * Sağlayıcı ailesine ve modelin `reasoningOptions` tipine göre üretilir.
 */
export function openAIThinkingFields(
  providerName: string,
  model: Model | undefined,
  level: ThinkingLevel,
): OpenAIThinkingFields {
  const thinkingBody: Record<string, unknown> = {};
  const effortBody: Record<string, unknown> = {};
  // Reasoning kapalı / Ollama modellerine düşünme alanı gönderilmez.
  if (model && (!model.capabilities.reasoning || model.provider === 'ollama')) {
    return { thinkingBody, effortBody };
  }
  const opts = model?.reasoningOptions ?? [];
  const hasEffortOpt = opts.some((o) => o.type === 'effort');
  const hasToggleOpt = opts.some((o) => o.type === 'toggle');
  // Seçenek yoksa (legacy/özel model) efor-uyumlu kabul edilir.
  const effortStyle = hasEffortOpt || !hasToggleOpt;
  const toggleStyle = hasToggleOpt;
  const isOpenRouter = providerName === 'openrouter';
  const fixedProvider =
    providerName === 'minimax' ||
    providerName === 'moonshotai' ||
    providerName === 'zhipuai' ||
    providerName === 'alibaba' ||
    providerName === 'githubcopilot';
  // Yeni sağlayıcılarda seçenek yoksa model sabit reasoning'li olabilir.
  if (fixedProvider && !hasEffortOpt && !hasToggleOpt) {
    if (providerName === 'zhipuai' && level !== 'off') {
      thinkingBody.thinking = { type: 'enabled' };
    }
    return { thinkingBody, effortBody };
  }

  if (level === 'off') {
    if (isOpenRouter) {
      effortBody.reasoning = toggleStyle && !hasEffortOpt ? { enabled: false } : { effort: 'none' };
    } else if (toggleStyle && !hasEffortOpt) {
      thinkingBody.thinking = { type: 'disabled' };
    } else {
      effortBody.reasoning_effort = 'none';
    }
    return { thinkingBody, effortBody };
  }

  if (isOpenRouter) {
    if (toggleStyle && !hasEffortOpt) {
      effortBody.reasoning = { enabled: true };
    } else {
      effortBody.reasoning = { effort: providerEffortValue(model, level) ?? level };
    }
    return { thinkingBody, effortBody };
  }

  if (effortStyle) {
    const value = providerEffortValue(model, level) ?? level;
    if (toggleStyle || providerName === 'zhipuai') {
      thinkingBody.thinking = { type: 'enabled' };
    }
    effortBody.reasoning_effort = value;
  } else {
    thinkingBody.thinking = { type: providerName === 'minimax' ? 'adaptive' : 'enabled' };
  }
  return { thinkingBody, effortBody };
}

export interface AnthropicThinkingFields {
  outputConfig?: { effort: string };
  thinking?: { type: 'enabled'; budget_tokens: number };
}

/** Anthropic: effort destekli modellerde `output_config.effort`, bütçe modunda thinking. */
export function anthropicThinkingFields(
  model: Model | undefined,
  level: ThinkingLevel,
  opts: { budgets?: Partial<ThinkingBudgets>; budgetOverride?: number } = {},
): AnthropicThinkingFields {
  if (level === 'off') return {};
  if (model && (!model.capabilities.reasoning || model.provider === 'ollama')) return {};
  const optTypes = model?.reasoningOptions ?? [];
  const hasEffort = optTypes.some((o) => o.type === 'effort');
  const hasToggle = optTypes.some((o) => o.type === 'toggle');
  const hasBudget = optTypes.some((o) => o.type === 'budget_tokens');
  const effortStyle = hasEffort || (!hasToggle && !hasBudget);
  const override = opts.budgetOverride;

  if (effortStyle) {
    const effort = providerEffortValue(model, level);
    const out: AnthropicThinkingFields = {};
    if (effort) out.outputConfig = { effort };
    if (typeof override === 'number' && Number.isFinite(override) && override > 0) {
      out.thinking = { type: 'enabled', budget_tokens: Math.floor(override) };
    }
    return out;
  }
  const budget = thinkingBudgetFor(level, opts.budgets, override);
  if (!budget) return {};
  return { thinking: { type: 'enabled', budget_tokens: budget } };
}

/** Gemini 3/4 `thinkingLevel` kullanır; 2.5 ve öncesi `thinkingBudget`. */
export function geminiUsesThinkingLevel(modelId: string): boolean {
  return modelId.startsWith('gemini-3') || modelId.startsWith('gemini-4');
}

/** Gemini 3/4 `thinkingLevel` için desteklenen seviyeye indirger. */
export function geminiThinkingLevel(effort: string): 'low' | 'medium' | 'high' {
  const value = normalizeThinkingLevel(effort);
  if (value === 'low' || value === 'medium' || value === 'high') return value;
  if (value === 'minimal' || value === 'off') return 'low';
  return 'high';
}

/** Gemini için `generationConfig.thinkingConfig` alanı. */
export function geminiThinkingConfig(
  modelId: string,
  model: Model | undefined,
  level: ThinkingLevel,
  opts: {
    budgets?: Partial<ThinkingBudgets>;
    budgetOverride?: number;
    maxOutputTokens?: number;
  } = {},
): Record<string, unknown> | undefined {
  if (model && (!model.capabilities.reasoning || model.provider === 'ollama')) return undefined;
  if (level === 'off') {
    return geminiUsesThinkingLevel(modelId) ? { thinkingLevel: 'minimal' } : { thinkingBudget: 0 };
  }
  if (geminiUsesThinkingLevel(modelId)) {
    const mapped = model?.thinkingLevelMap?.[level];
    const value = typeof mapped === 'string' ? mapped : geminiThinkingLevel(level);
    return { thinkingLevel: value };
  }
  const budget = thinkingBudgetFor(level, opts.budgets, opts.budgetOverride);
  if (!budget) return undefined;
  const capped =
    typeof opts.maxOutputTokens === 'number' && opts.maxOutputTokens > 0
      ? Math.min(budget, opts.maxOutputTokens)
      : budget;
  return { thinkingBudget: capped };
}
