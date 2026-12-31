/**
 * Ayarlar taslağı — store durumundan saf olarak kurulur.
 *
 * Bu modül `index.tsx`'ten ayrıdır ki "store → draft" kopyalaması test
 * edilebilsin: bir alan burada unutulursa modal açılışında varsayılana döner
 * ve sonraki kayıtta kullanıcının ayarını ezer (ör. `disabledProviders`).
 */
import { PROVIDER_IDS } from '../../lib/providers';
import { DEFAULT_OLLAMA_URL } from '../../lib/providers/ollama';
import { normalizeCommandPolicy } from '../../lib/engine/commandPolicy';
import { DEFAULT_THINKING_BUDGETS } from '../../lib/providers/thinking';
import { fieldOf, useSettingsStore } from '../../store/settings';
import type { Draft, SecretDraft } from './types';
import { emptySecret, serializeEnv } from './types';

export type SettingsState = ReturnType<typeof useSettingsStore.getState>;

export function blankDraft(): Draft {
  const secrets: Record<string, SecretDraft> = {};
  for (const p of PROVIDER_IDS) {
    if (p === 'ollama') continue;
    secrets[p] = emptySecret();
  }
  return {
    secrets,
    disabledProviders: [],
    ollamaUrl: DEFAULT_OLLAMA_URL,
    baseUrlOverride: {},
    customs: [],
    activeEndpointId: null,
    currentModel: '',
    customModels: [],
    disabledModels: [],
    modelParams: {},
    modelThinkingLevels: {},
    defaultThinkingLevel: 'medium',
    thinkingBudgets: { ...DEFAULT_THINKING_BUDGETS },
    fallbackModel: '',
    prices: {},
    systemPrompt: '',
    fontSize: 13,
    summarizerProvider: '',
    summarizerModel: '',
    showThinking: true,
    cachePrompts: true,
    mcps: [],
    acps: [],
    customAllowList: [],
    commandPolicy: 'ask',
    execTimeoutMs: 300_000,
    mcpTimeoutMs: 120_000,
    agentMaxSteps: 0,
    teamBudgetTokens: 0,
    teamBudgetUsd: 0,
    auditEnabled: true,
    offlineMode: false,
    disableCatalogRefresh: false,
    // Store varsayılanlarıyla aynı: normal kontrast + Inter arayüz fontu açık.
    contrast: 'normal',
    uiFont: 'inter',
    clockFormat: '24h',
    showTimestamps: true,
    hiddenDockTabs: [],
    chatBackground: 'none',
    chatBackgroundColor: 'accent',
    chatBackgroundOpacity: 55,
    chatBackgroundBlur: 6,
    backgroundImage: '',
    motionLevel: 'full',
    messageAnimation: 'rise',
    language: 'auto',
  };
}

/** Store'daki kalıcı ayarlardan düzenlenebilir taslağı üretir (secret'lar hariç). */
export function draftFromStore(s: SettingsState): Draft {
  const next = blankDraft();
  next.disabledProviders = [...s.disabledProviders];
  next.ollamaUrl = s.apiKeys.ollamaUrl || DEFAULT_OLLAMA_URL;
  next.baseUrlOverride = { ...s.baseUrlOverride };
  next.activeEndpointId = s.activeEndpointId;
  next.currentModel = s.currentModel;
  next.customModels = s.customModels.map((m) => ({ ...m, capabilities: { ...m.capabilities } }));
  next.disabledModels = [...s.disabledModels];
  next.modelParams = JSON.parse(JSON.stringify(s.modelParams)) as Draft['modelParams'];
  next.modelThinkingLevels = { ...s.modelThinkingLevels };
  next.defaultThinkingLevel = s.defaultThinkingLevel;
  next.thinkingBudgets = { ...s.thinkingBudgets };
  next.fallbackModel = s.fallbackModel;
  next.prices = JSON.parse(JSON.stringify(s.prices)) as Draft['prices'];
  next.systemPrompt = s.systemPrompt;
  next.fontSize = s.fontSize;
  next.summarizerProvider = s.summarizerProvider;
  next.summarizerModel = s.summarizerModel;
  next.showThinking = s.showThinking;
  next.cachePrompts = s.cachePrompts;
  next.customAllowList = [...s.customAllowList];
  next.commandPolicy = normalizeCommandPolicy(s.commandPolicy);
  next.execTimeoutMs = s.execTimeoutMs;
  next.mcpTimeoutMs = s.mcpTimeoutMs;
  next.agentMaxSteps = s.agentMaxSteps;
  next.teamBudgetTokens = s.teamBudgetTokens ?? 0;
  next.teamBudgetUsd = s.teamBudgetUsd ?? 0;
  next.auditEnabled = s.auditEnabled;
  next.offlineMode = s.offlineMode;
  next.disableCatalogRefresh = s.disableCatalogRefresh;
  next.contrast = s.contrast;
  next.uiFont = s.uiFont;
  next.clockFormat = s.clockFormat;
  next.showTimestamps = s.showTimestamps;
  next.hiddenDockTabs = [...s.hiddenDockTabs];
  next.chatBackground = s.chatBackground;
  next.chatBackgroundColor = s.chatBackgroundColor;
  next.chatBackgroundOpacity = s.chatBackgroundOpacity;
  next.chatBackgroundBlur = s.chatBackgroundBlur;
  next.backgroundImage = s.backgroundImage;
  next.motionLevel = s.motionLevel;
  next.messageAnimation = s.messageAnimation;
  next.language = s.language;
  next.mcps = s.mcpServers.map((m) => ({
    key: m.id,
    id: m.id,
    isNew: false,
    name: m.name,
    transport: m.transport,
    url: m.url ?? '',
    command: m.command ?? '',
    argsText: (m.args ?? []).join('\n'),
    envText: serializeEnv(m.envKeys ?? [], s.mcpSecrets[m.id] ?? {}),
    enabled: m.enabled,
    allowedText: (m.allowedTools ?? []).join(', '),
    removed: false,
  }));
  next.acps = s.acpAgents.map((a) => ({
    key: a.id,
    id: a.id,
    isNew: false,
    name: a.name,
    command: a.command,
    argsText: a.args.join('\n'),
    envText: serializeEnv(a.envKeys ?? [], s.acpSecrets[a.id] ?? {}),
    enabled: a.enabled,
    removed: false,
  }));
  next.customs = s.customEndpoints.map((e) => ({
    key: e.id,
    id: e.id,
    isNew: false,
    name: e.name,
    baseUrl: e.baseUrl,
    modelsText: e.models.join('\n'),
    secret: emptySecret(),
    removed: false,
  }));
  return next;
}

/** Açılış ipuçları için sağlayıcı + özel uç secret'larının bellek değerleri. */
export function memorySecretsOf(s: SettingsState): Record<string, string> {
  const memorySecrets: Record<string, string> = {};
  for (const p of PROVIDER_IDS) {
    if (p === 'ollama') continue;
    memorySecrets[p] = s.apiKeys[fieldOf(p)] ?? '';
  }
  for (const e of s.customEndpoints) {
    memorySecrets[e.id] = s.customSecrets[e.id] ?? '';
  }
  return memorySecrets;
}
