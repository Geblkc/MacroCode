import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { invoke } from '@tauri-apps/api/core';
import type {
  AcpAgentConfig,
  ApiKeys,
  CustomEndpoint,
  CustomModel,
  DiscoveredModel,
  LiveCatalog,
  McpServerConfig,
  Model,
  ModelParams,
  ModelPrice,
  ModelsDevCatalog,
  Provider,
  ThinkingBudgets,
  ThinkingLevel,
} from '../types';
import {
  ALL_MODELS,
  PROVIDER_DEFS,
  PROVIDER_IDS,
  firstEnabledProvider,
  hasProviderKey,
  toRegistryModel,
} from '../lib/providers';
import {
  buildCatalogIndex,
  catalogPriceOf,
  matchCatalogEntry,
  setActiveCatalog,
} from '../lib/providers/catalog';
import {
  fetchModelsDevCatalog,
  loadCachedCatalog,
  saveCachedCatalog,
  setCatalogOffline,
} from '../lib/providers/modelsDev';
import {
  isLiveStale,
  loadCachedLiveCatalog,
  saveCachedLiveCatalog,
  setActiveLiveCatalog,
} from '../lib/providers/liveCatalog';
import { discoverProviderModels } from '../lib/providers/discovery';
import {
  DEFAULT_THINKING_BUDGETS,
  normalizeThinkingLevel,
  THINKING_LEVELS,
} from '../lib/providers/thinking';
import { isTauri } from '../lib/tauri';
import { pruneMcpPool } from '../lib/engine/mcp/pool';
import { normalizeCommandPolicy } from '../lib/engine/commandPolicy';
import type { CommandPolicy } from '../lib/engine/types';
import { t } from '../lib/i18n/core';
import type { LanguageSetting } from '../lib/i18n/types';
import { normalizeHiddenDockTabs, type DockTab } from './dock';
import {
  clampBlur,
  clampOpacity,
  normalizeAppearance,
  normalizeBackgroundImage,
  type ChatBackgroundColor,
  type ChatBackgroundId,
  type MessageAnimation,
  type MotionLevel,
} from '../lib/appearance';

export { isTauri };

export const DEFAULT_MODELS: Record<Provider, string> = Object.fromEntries(
  PROVIDER_IDS.map((p) => [p, PROVIDER_DEFS[p].defaultModel]),
) as Record<Provider, string>;

const EMPTY_KEYS: ApiKeys = {
  anthropic: '',
  openai: '',
  gemini: '',
  ollamaUrl: 'http://localhost:11434',
  openrouter: '',
  deepseek: '',
  xai: '',
  minimax: '',
  moonshotai: '',
  zhipuai: '',
  nvidia: '',
  evren: '',
  githubcopilot: '',
  abacus: '',
  alibaba: '',
  bedrock: '',
  cloudflare: '',
  commandcode: '',
  deepinfra: '',
  huggingface: '',
  kilogateway: '',
  meta: '',
  mistral: '',
  vercel: '',
  opencode: '',
};

/** Provider -> keystore anahtar adi (`ollama` URL saklar). */
export function storeKeyOf(provider: Provider): string {
  return provider === 'ollama' ? 'ollamaUrl' : provider;
}

/** Provider -> ApiKeys alani. */
export function fieldOf(provider: Provider): keyof ApiKeys {
  return provider === 'ollama' ? 'ollamaUrl' : (provider as keyof ApiKeys);
}

export function providerNeedsKey(provider: Provider): boolean {
  return PROVIDER_DEFS[provider]?.needsKey ?? true;
}

/** Kayıtlı `disabledProviders` doğrulanır: bilinmeyen/tekrar değerler ayıklanır. */
export function normalizeDisabledProviders(value: unknown): Provider[] {
  if (!Array.isArray(value)) return [];
  const out: Provider[] = [];
  for (const v of value) {
    if (typeof v !== 'string') continue;
    if (!(PROVIDER_IDS as string[]).includes(v)) continue;
    const p = v as Provider;
    if (!out.includes(p)) out.push(p);
  }
  return out;
}

/** Kanonik olmayan/bozuk düşünme bütçelerini varsayılanlarla birleştirir. */
export function normalizeThinkingBudgets(raw: unknown): ThinkingBudgets {
  const out: ThinkingBudgets = { ...DEFAULT_THINKING_BUDGETS };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const level of THINKING_LEVELS) {
    if (level === 'off') continue;
    const value = (raw as Record<string, unknown>)[level];
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
      out[level] = Math.floor(value);
    }
  }
  return out;
}

/** `provider/modelId` anahtarlı model düşünme düzeyi haritasını doğrular. */
export function normalizeModelThinkingLevels(raw: unknown): Record<string, ThinkingLevel> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, ThinkingLevel> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!key.trim()) continue;
    const level = normalizeThinkingLevel(value);
    if (level) out[key] = level;
  }
  return out;
}

/**
 * Eski `modelParams[model].reasoningEffort` / `reasoningEnabled` kayıtlarını
 * kanonik düşünme düzeyi haritasına taşır ve eski alanları temizler.
 * Açık yeni kayıtlar (`modelThinkingLevels`) kazanır.
 */
export function migrateLegacyModelParams(
  rawParams: unknown,
  rawLevels: unknown,
  customs: CustomModel[] = [],
): {
  modelParams: Record<string, ModelParams>;
  modelThinkingLevels: Record<string, ThinkingLevel>;
} {
  const modelThinkingLevels = normalizeModelThinkingLevels(rawLevels);
  const modelParams: Record<string, ModelParams> = {};
  if (!rawParams || typeof rawParams !== 'object' || Array.isArray(rawParams)) {
    return { modelParams, modelThinkingLevels };
  }
  const registry = [...ALL_MODELS, ...customs.map(toRegistryModel)];
  for (const [id, raw] of Object.entries(rawParams as Record<string, unknown>)) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const src = raw as Record<string, unknown>;
    const cleaned: ModelParams = {};
    if (typeof src.temperature === 'number' && Number.isFinite(src.temperature)) {
      cleaned.temperature = src.temperature;
    }
    if (typeof src.maxTokens === 'number' && Number.isFinite(src.maxTokens) && src.maxTokens > 0) {
      cleaned.maxTokens = Math.floor(src.maxTokens);
    }
    if (typeof src.topP === 'number' && Number.isFinite(src.topP)) {
      cleaned.topP = src.topP;
    }
    if (
      typeof src.thinkingBudget === 'number' &&
      Number.isFinite(src.thinkingBudget) &&
      src.thinkingBudget > 0
    ) {
      cleaned.thinkingBudget = Math.floor(src.thinkingBudget);
    }
    if (Object.keys(cleaned).length > 0) modelParams[id] = cleaned;

    const hasLegacy =
      typeof src.reasoningEffort === 'string' || typeof src.reasoningEnabled === 'boolean';
    if (!hasLegacy) continue;
    let level: ThinkingLevel | undefined = normalizeThinkingLevel(src.reasoningEffort);
    if (src.reasoningEnabled === false) level = 'off';
    else if (!level) level = 'medium';
    const meta = registry.find((m) => m.id === id);
    const key = meta ? `${meta.provider}/${meta.id}` : id;
    if (!(key in modelThinkingLevels)) modelThinkingLevels[key] = level;
  }
  return { modelParams, modelThinkingLevels };
}

interface SettingsStore {
  apiKeys: ApiKeys;
  currentProvider: Provider;
  currentModel: string;
  systemPrompt: string;
  fontSize: number;
  /** key_status sonucu: hangi saglayici bagli (deger degil, var/yok). */
  keyStatus: Record<Provider, boolean>;
  /**
   * Kullanıcı tarafından KAPATILAN sağlayıcılar. Anahtar kayıtlı olsa bile
   * model listelerinde görünmez ve istekler reddedilir (anahtar silinmez).
   */
  disabledProviders: Provider[];
  /** Yerleşik sağlayıcıda özel taban URL (proxy/Azure-benzeri uçlar). */
  baseUrlOverride: Partial<Record<Provider, string>>;
  /** OpenAI-uyumlu özel uçlar (metadata; secret HARİÇ — persist edilir). */
  customEndpoints: CustomEndpoint[];
  /** Aktif özel uç id'si; null = yerleşik sağlayıcı akışı. */
  activeEndpointId: string | null;
  /** Özel uç secret'ları — SADECE bellek. Persist'e yazılmaz (bkz. partialize). */
  customSecrets: Record<string, string>;
  /** Elle eklenen modeller (registry ile birleştirilir, çakışırsa custom kazanır). */
  customModels: CustomModel[];
  /** Açılır listelerde gizlenen model id'leri (seçili rozet korunur). */
  disabledModels: string[];
  /** Model başına istek parametreleri (boş = sağlayıcı varsayılanı). */
  modelParams: Record<string, ModelParams>;
  /** Model bazlı varsayılan düşünme düzeyi (`provider/modelId` anahtarlı). */
  modelThinkingLevels: Record<string, ThinkingLevel>;
  /** Yeni oturumlar için global varsayılan düşünme düzeyi (pi: medium). */
  defaultThinkingLevel: ThinkingLevel;
  /** Seviye başına token bütçesi (bütçe tabanlı modeller için). */
  thinkingBudgets: ThinkingBudgets;
  /** Yedek model id'si (boş = kapalı; sohbet akışında tek retry). */
  fallbackModel: string;
  /** 1M token başına USD fiyatı (girdi/çıktı); eksikse maliyet hesaplanmaz. */
  prices: Record<string, ModelPrice>;
  /** API'den keşfedilen, henüz eklenmemiş modeller. */
  discovered: DiscoveredModel[];
  /**
   * models.dev kataloğu (bellekte tutulur, persist EDİLMEZ — 500+ model).
   * Yerleşik modellerin metadata'sını zenginleştirir ve katalog fiyatlarını
   * `prices` tablosunu otomatik doldurmak için kaynak olur.
   */
  modelsDevCatalog: ModelsDevCatalog | null;
  /**
   * Sağlayıcı API'lerinden canlı çekilen model listeleri (bellekte; ayrı
   * localStorage önbelleği vardır). Dolu olan sağlayıcıda `resolveModels()`
   * bu listeyi kullanır, yoksa mevcut kataloğa düşer.
   */
  liveCatalog: LiveCatalog | null;
  /** Canlı liste yenileme hataları (sağlayıcı bazında; eski liste korunur). */
  liveErrors: Partial<Record<Provider, string>>;
  /** Şu anda yenilenen sağlayıcılar (UI durumu). */
  liveBusy: Partial<Record<Provider, boolean>>;
  /** Faz 2 (K4): özetleyici sağlayıcı — boş = aktif sağlayıcı. */
  summarizerProvider: Provider | '';
  /** Faz 2 (K4): özetleyici model — boş = aktif model. */
  summarizerModel: string;
  /** Faz 4: reasoning/thinking bloğunu terminalde göster (default true). */
  showThinking: boolean;
  /**
   * Faz 11: prompt cache (önbellek) — sağlayıcı tarafında önek önbelleğe alınır,
   * maliyet düşer (varsayılan açık; kapalıysa `cache_control` gönderilmez).
   */
  cachePrompts: boolean;
  /** Faz 5: MCP sunucuları (metadata; secret HARİÇ — persist edilir). */
  mcpServers: McpServerConfig[];
  /** MCP env değerleri — SADECE bellek. Persist'e yazılmaz (bkz. partialize). */
  mcpSecrets: Record<string, Record<string, string>>;
  /** ACP ajan tanımları (metadata; secret HARİÇ — persist edilir). */
  acpAgents: AcpAgentConfig[];
  /** ACP env değerleri — SADECE bellek. Persist'e yazılmaz (bkz. partialize). */
  acpSecrets: Record<string, Record<string, string>>;
  /** Faz 6: kullanıcı shell uzantıları ("docker ps" satırları). */
  customAllowList: string[];
  /**
   * Komut çalıştırma kademesi (GLOBAL ayar — tüm workspace'lerde geçerli).
   * `off` = komutlar tamamen kapalı, `readonly` = yalnız güvenli inceleme,
   * `ask` = varsayılan (allowlist içi onaylı), `auto-allowlist` = allowlist içi
   * onaysız. Onay modundan (`approvalMode`) bağımsızdır ve yalnızca daraltır.
   */
  commandPolicy: CommandPolicy;
  /** P0.2: exec için genel timeout üst sınırı (ms). */
  execTimeoutMs: number;
  /** MCP istekleri için boşta kalma zaman aşımı (ms); progress sıfırlar. */
  mcpTimeoutMs: number;
  /** Agent adım üst sınırı. `0` = sınırsız (varsayılan); 1–200 = güvenlik sönümü. */
  agentMaxSteps: number;
  /** P1: takım koşusu toplam token tavanı. `0` = sınırsız. */
  teamBudgetTokens: number;
  /** P1: takım koşusu toplam tahmini USD tavanı. `0` = sınırsız. */
  teamBudgetUsd: number;
  /** Faz 6: denetim kaydı tutulsun mu (default true). */
  auditEnabled: boolean;
  /** Görünüm: yüksek kontrast paleti (token override). */
  contrast: ContrastMode;
  /** Görünüm: arayüz kabuğunun fontu (monospace ↔ Inter). */
  uiFont: UiFontMode;
  /** Görünüm: saat biçimi (terminal zaman damgaları). */
  clockFormat: ClockFormat;
  /** Görünüm: terminalde zaman damgası gösterilsin mi. */
  showTimestamps: boolean;
  /** Görünüm: sidebar genişliği (px). */
  sidebarWidth: number;
  /** Görünüm: sidebar daraltılmış mı (ikon rayı). */
  sidebarCollapsed: boolean;
  /**
   * Görünüm: sağ panelde gizlenen sekmeler. Ayarlar → Görünüm'den
   * eklenip kaldırılır; boş = tüm sekmeler görünür.
   */
  hiddenDockTabs: DockTab[];
  /** Görünüm: sohbet arka planı deseni/görseli. */
  chatBackground: ChatBackgroundId;
  /** Görünüm: arka plan neon vurgu rengi. */
  chatBackgroundColor: ChatBackgroundColor;
  /** Görünüm: arka plan katmanı opaklığı (0–100). */
  chatBackgroundOpacity: number;
  /** Görünüm: görsel arka plan bulanıklığı (0–24px). */
  chatBackgroundBlur: number;
  /** Görünüm: özel arka plan görseli (sıkıştırılmış data URL; boş = yok). */
  backgroundImage: string;
  /** Görünüm: hareket profili (tam / hafif / kapalı). */
  motionLevel: MotionLevel;
  /** Görünüm: mesaj giriş animasyonu stili. */
  messageAnimation: MessageAnimation;
  /** Arayüz dili: 'auto' = sistem diline göre çözülür. */
  language: LanguageSetting;
  /** Açılışta günde en fazla bir kez güncelleme kontrolü yapılsın mı. */
  autoUpdateCheck: boolean;
  /** Son güncelleme kontrolü zamanı (ms). */
  lastUpdateCheck: number;
  /** Açılış bildirimi susturulan sürüm (boş = yok). */
  ignoredUpdateVersion: string;
  /**
   * Faz 5 (Harness): "Yalnızca model endpoint'i" — açıkken models.dev, canlı
   * katalog ve güncelleme kontrolü gibi dış servis çağrıları yapılmaz.
   */
  offlineMode: boolean;
  /** Faz 5 (Harness): katalog (models.dev + canlı liste) yenilemesini kapat. */
  disableCatalogRefresh: boolean;

  setApiKey: (provider: Provider, key: string) => void;
  /** Sağlayıcıyı etkinleştir/devre dışı bırak (anahtar korunur). */
  setProviderEnabled: (provider: Provider, enabled: boolean) => void;
  setProvider: (provider: Provider) => void;
  setModel: (model: string) => void;
  setSystemPrompt: (prompt: string) => void;
  setFontSize: (size: number) => void;
  setBaseUrlOverride: (provider: Provider, url: string) => void;
  setCustomEndpoints: (list: CustomEndpoint[]) => void;
  setCustomSecret: (id: string, key: string) => void;
  clearCustomSecret: (id: string) => void;
  setActiveEndpoint: (id: string | null) => void;
  setCustomModels: (list: CustomModel[]) => void;
  toggleModel: (id: string) => void;
  setModelParams: (id: string, params: ModelParams) => void;
  /** Model bazlı varsayılan düşünme düzeyi yaz; `null` = kaldır. */
  setModelThinkingLevel: (key: string, level: ThinkingLevel | null) => void;
  setDefaultThinkingLevel: (level: ThinkingLevel) => void;
  /** Global seviye bütçelerini kısmen güncelle (geçersizler varsayılana döner). */
  setThinkingBudgets: (budgets: Partial<ThinkingBudgets>) => void;
  setFallbackModel: (id: string) => void;
  setPrice: (id: string, price: ModelPrice) => void;
  /** Fiyat tablosunu toplu güncelle (katalog fiyatlarını uygular). */
  setPrices: (prices: Record<string, ModelPrice>) => void;
  setDiscovered: (list: DiscoveredModel[]) => void;
  /** models.dev kataloğunu yükle (global katalog da güncellenir). */
  setModelsDevCatalog: (catalog: ModelsDevCatalog | null) => void;
  /** models.dev kataloğunu önbellekten yükle (boot; ağ trafiği üretmez). */
  loadModelsDevCatalog: () => void;
  /** models.dev kataloğunu ağdan yenile — fiyatlar otomatik dolar. */
  refreshModelsDevCatalog: (fetchImpl?: typeof fetch) => Promise<ModelsDevCatalog>;
  /** Canlı model listesini önbellekten yükle (boot; ağ trafiği üretmez). */
  loadLiveCatalog: () => void;
  /**
   * Sağlayıcı API'sinden model listesini yenile.
   * - `provider` verilmezse anahtarı olan tüm sağlayıcılar (bayat olanlar).
   * - `force` = TTL kontrolünü atla (anahtar ekleme / elle yenileme).
   */
  refreshLiveCatalog: (provider?: Provider, force?: boolean) => Promise<void>;
  /** Sağlayıcının canlı listesini sil (anahtar kaldırıldığında). */
  clearLiveCatalog: (provider: Provider) => void;
  setSummarizerProvider: (p: Provider | '') => void;
  setSummarizerModel: (id: string) => void;
  setShowThinking: (v: boolean) => void;
  /** Faz 11: prompt cache açık/kapalı. */
  setCachePrompts: (v: boolean) => void;
  setMcpServers: (list: McpServerConfig[]) => void;
  setMcpEnv: (serverId: string, env: Record<string, string>) => void;
  clearMcpEnv: (serverId: string) => void;
  /** ACP ajan listesini güncelle (metadata; secret'lar ayrı). */
  setAcpAgents: (list: AcpAgentConfig[]) => void;
  setAcpEnv: (agentId: string, env: Record<string, string>) => void;
  clearAcpEnv: (agentId: string) => void;
  setCustomAllowList: (list: string[]) => void;
  /** Komut kademesini değiştirir (geçersiz değer güvenli varsayılana düşer). */
  setCommandPolicy: (v: CommandPolicy) => void;
  /** P0.2: exec timeout üst sınırı (1 sn–600 sn aralığına kırpılır). */
  setExecTimeoutMs: (ms: number) => void;
  /** MCP boşta kalma timeout'u (5 sn–600 sn aralığına kırpılır). */
  setMcpTimeoutMs: (ms: number) => void;
  /** Agent adım sınırı (0 = sınırsız, 1–200 aralığına kırpılır). */
  setAgentMaxSteps: (n: number) => void;
  /** P1: takım token tavanı (0 = sınırsız, üst sınır 1 milyar). */
  setTeamBudgetTokens: (n: number) => void;
  /** P1: takım USD tavanı (0 = sınırsız, üst sınır 10.000). */
  setTeamBudgetUsd: (n: number) => void;
  setAuditEnabled: (v: boolean) => void;
  /** Faz 5 (Harness): yalnızca model endpoint'i modu. */
  setOfflineMode: (v: boolean) => void;
  /** Faz 5 (Harness): katalog yenilemesini kapat. */
  setDisableCatalogRefresh: (v: boolean) => void;
  setContrast: (v: ContrastMode) => void;
  setUiFont: (v: UiFontMode) => void;
  setClockFormat: (v: ClockFormat) => void;
  setShowTimestamps: (v: boolean) => void;
  setSidebarWidth: (px: number) => void;
  setSidebarCollapsed: (v: boolean) => void;
  /** Sağ panel sekmelerini gizle/göster (bilinmeyen değerler ayıklanır). */
  setHiddenDockTabs: (tabs: DockTab[]) => void;
  /** Tek sekmeyi gizli/görünür yapar. */
  toggleDockTab: (tab: DockTab) => void;
  setChatBackground: (v: ChatBackgroundId) => void;
  setChatBackgroundColor: (v: ChatBackgroundColor) => void;
  setChatBackgroundOpacity: (v: number) => void;
  setChatBackgroundBlur: (v: number) => void;
  setBackgroundImage: (v: string) => void;
  setMotionLevel: (v: MotionLevel) => void;
  setMessageAnimation: (v: MessageAnimation) => void;
  setLanguage: (v: LanguageSetting) => void;
  setAutoUpdateCheck: (v: boolean) => void;
  setLastUpdateCheck: (ts: number) => void;
  setIgnoredUpdateVersion: (version: string) => void;
  loadFromStore: () => Promise<void>;
  saveToStore: () => Promise<void>;
}

const noopStorage = {
  getItem: (_name: string): string | null => null,
  setItem: (_name: string, _value: string): void => {},
  removeItem: (_name: string): void => {},
};

const EMPTY_STATUS = Object.fromEntries(PROVIDER_IDS.map((p) => [p, false])) as Record<
  Provider,
  boolean
>;

/** Aynı sağlayıcı için eşzamanlı canlı katalog isteğini engeller. */
const liveInFlight = new Set<Provider>();

/* ── Görünüm tipleri ── */

/** Yüksek kontrast paleti. */
export type ContrastMode = 'normal' | 'high';
/** Arayüz kabuğu fontu. */
export type UiFontMode = 'mono' | 'inter';
/** Saat biçimi (terminal zaman damgaları). */
export type ClockFormat = '24h' | '12h';

export const SIDEBAR_MIN = 180;
export const SIDEBAR_MAX = 420;
/** Prototip kabuk ölçüsü (design/UI.html: --side-w 272px). */
export const SIDEBAR_DEFAULT = 272;

/** Sidebar genişliğini güvenli aralığa sıkıştır. */
export function clampSidebarWidth(px: number): number {
  if (!Number.isFinite(px)) return SIDEBAR_DEFAULT;
  return Math.round(Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, px)));
}

export const useSettingsStore = create<SettingsStore>()(
  persist(
    (set, get) => ({
      apiKeys: { ...EMPTY_KEYS },
      currentProvider: 'anthropic',
      currentModel: DEFAULT_MODELS.anthropic,
      systemPrompt: '',
      fontSize: 13,
      keyStatus: { ...EMPTY_STATUS },
      disabledProviders: [],
      baseUrlOverride: {},
      customEndpoints: [],
      activeEndpointId: null,
      customSecrets: {},
      customModels: [],
      disabledModels: [],
      modelParams: {},
      modelThinkingLevels: {},
      defaultThinkingLevel: 'medium',
      thinkingBudgets: { ...DEFAULT_THINKING_BUDGETS },
      fallbackModel: '',
      prices: {},
      discovered: [],
      modelsDevCatalog: null,
      liveCatalog: null,
      liveErrors: {},
      liveBusy: {},
      summarizerProvider: '',
      summarizerModel: '',
      showThinking: true,
      cachePrompts: true,
      mcpServers: [],
      mcpSecrets: {},
      acpAgents: [],
      acpSecrets: {},
      customAllowList: [],
      // Varsayılan kademe `ask` = bugünkü davranış (allowlist içi onaylı,
      // dışı onay kartına düşer). Eski kayıtlarda alan yok → bu değer.
      commandPolicy: 'ask',
      execTimeoutMs: 300_000,
      mcpTimeoutMs: 120_000,
      agentMaxSteps: 0,
      teamBudgetTokens: 0,
      teamBudgetUsd: 0,
      auditEnabled: true,
      // Görünüm varsayılanları: normal kontrast + Inter arayüz fontu AÇIK.
      // (Kullanıcı Ayarlar → Görünüm'den yüksek kontrasta geçebilir; persist
      //  edilen değer varsa o kazanır.)
      contrast: 'normal',
      uiFont: 'inter',
      clockFormat: '24h',
      showTimestamps: true,
      sidebarWidth: SIDEBAR_DEFAULT,
      sidebarCollapsed: false,
      hiddenDockTabs: [],
      chatBackground: 'none',
      chatBackgroundColor: 'accent',
      chatBackgroundOpacity: 55,
      chatBackgroundBlur: 6,
      backgroundImage: '',
      motionLevel: 'full',
      messageAnimation: 'rise',
      language: 'auto',
      autoUpdateCheck: true,
      lastUpdateCheck: 0,
      ignoredUpdateVersion: '',
      offlineMode: false,
      disableCatalogRefresh: false,

      setApiKey: (provider, key) => {
        const field = fieldOf(provider);
        set((s) => ({ apiKeys: { ...s.apiKeys, [field]: key } }));
        // Kalici yazma arka planda; hata sessizce yoksayilir (boot'ta tekrar denenecek).
        void get()
          .saveToStore()
          .catch(() => {});
        // Anahtar eklenince canlı model listesini hemen çek; silinince temizle.
        // Çevrimdışı modda dış servis çağrısı yapılmaz (Faz 5).
        if (key.trim()) {
          if (!get().offlineMode && !get().disableCatalogRefresh) {
            void get().refreshLiveCatalog(provider, true);
          }
        } else get().clearLiveCatalog(provider);
      },

      setProviderEnabled: (provider, enabled) =>
        set((s) => {
          const has = s.disabledProviders.includes(provider);
          if (enabled) {
            return has
              ? { disabledProviders: s.disabledProviders.filter((p) => p !== provider) }
              : s;
          }
          if (has) return s;
          const disabledProviders = [...s.disabledProviders, provider];
          // Aktif sağlayıcı kapatıldıysa kullanılabilir ilk sağlayıcıya geç.
          if (s.currentProvider !== provider) return { disabledProviders };
          const next = firstEnabledProvider(PROVIDER_IDS, s.apiKeys, disabledProviders);
          if (!next) return { disabledProviders };
          return {
            disabledProviders,
            currentProvider: next,
            currentModel: DEFAULT_MODELS[next],
          };
        }),

      setProvider: (provider) =>
        set({ currentProvider: provider, currentModel: DEFAULT_MODELS[provider] }),

      setModel: (model) => set({ currentModel: model }),

      setSystemPrompt: (prompt) => set({ systemPrompt: prompt }),

      setFontSize: (size) => set({ fontSize: Math.min(20, Math.max(11, Math.round(size))) }),

      setBaseUrlOverride: (provider, url) => {
        set((s) => {
          const next = { ...s.baseUrlOverride };
          if (url.trim()) next[provider] = url.trim();
          else delete next[provider];
          return { baseUrlOverride: next };
        });
        const st = get();
        if (hasProviderKey(provider, st.apiKeys) && !st.offlineMode && !st.disableCatalogRefresh) {
          void st.refreshLiveCatalog(provider, true);
        }
      },

      setCustomEndpoints: (list) => set({ customEndpoints: list }),

      setCustomSecret: (id, key) =>
        set((s) => ({ customSecrets: { ...s.customSecrets, [id]: key } })),

      clearCustomSecret: (id) =>
        set((s) => {
          if (!(id in s.customSecrets)) return s;
          const next = { ...s.customSecrets };
          delete next[id];
          return { customSecrets: next };
        }),

      setActiveEndpoint: (id) => set({ activeEndpointId: id }),

      setCustomModels: (list) => set({ customModels: list }),

      toggleModel: (id) =>
        set((s) => ({
          disabledModels: s.disabledModels.includes(id)
            ? s.disabledModels.filter((m) => m !== id)
            : [...s.disabledModels, id],
        })),

      setModelParams: (id, params) =>
        set((s) => {
          const cleaned: ModelParams = {};
          if (params.temperature !== undefined && Number.isFinite(params.temperature)) {
            cleaned.temperature = params.temperature;
          }
          if (
            params.maxTokens !== undefined &&
            Number.isFinite(params.maxTokens) &&
            params.maxTokens > 0
          ) {
            cleaned.maxTokens = Math.floor(params.maxTokens);
          }
          if (params.topP !== undefined && Number.isFinite(params.topP)) {
            cleaned.topP = params.topP;
          }
          if (
            params.thinkingBudget !== undefined &&
            Number.isFinite(params.thinkingBudget) &&
            params.thinkingBudget > 0
          ) {
            cleaned.thinkingBudget = Math.floor(params.thinkingBudget);
          }
          const next = { ...s.modelParams };
          if (Object.keys(cleaned).length === 0) delete next[id];
          else next[id] = cleaned;
          return { modelParams: next };
        }),

      setModelThinkingLevel: (key, level) =>
        set((s) => {
          const next = { ...s.modelThinkingLevels };
          if (!key || level === null) delete next[key];
          else next[key] = level;
          return { modelThinkingLevels: next };
        }),

      setDefaultThinkingLevel: (level) =>
        set({ defaultThinkingLevel: normalizeThinkingLevel(level) ?? 'medium' }),

      setThinkingBudgets: (budgets) =>
        set((s) => ({
          thinkingBudgets: normalizeThinkingBudgets({ ...s.thinkingBudgets, ...budgets }),
        })),

      setFallbackModel: (id) => set({ fallbackModel: id }),

      setPrice: (id, price) =>
        set((s) => {
          const valid =
            Number.isFinite(price.input) &&
            Number.isFinite(price.output) &&
            price.input >= 0 &&
            price.output >= 0;
          const next = { ...s.prices };
          if (!valid || (price.input === 0 && price.output === 0)) delete next[id];
          else {
            const row: ModelPrice = { input: price.input, output: price.output };
            if (price.cacheRead !== undefined) row.cacheRead = price.cacheRead;
            if (price.cacheWrite !== undefined) row.cacheWrite = price.cacheWrite;
            next[id] = row;
          }
          return { prices: next };
        }),

      setPrices: (prices) => set({ prices: { ...prices } }),

      setDiscovered: (list) => set({ discovered: list }),

      setModelsDevCatalog: (catalog) => {
        // Global katalog: `resolveModels`/`getModel` zenginleştirmeyi bundan okur.
        setActiveCatalog(catalog);
        set((s) => {
          const next = { ...s.prices };
          if (catalog) {
            const index = buildCatalogIndex(catalog);
            const candidates: Model[] = [
              ...ALL_MODELS,
              ...s.customModels.map((c) => toRegistryModel(c)),
            ];
            for (const m of candidates) {
              // Elle girilmiş fiyat KAZANIR (katalog onu ezmaz).
              if (next[m.id]) continue;
              const price = catalogPriceOf(matchCatalogEntry(m, index));
              if (price) next[m.id] = price;
            }
          }
          return { modelsDevCatalog: catalog, prices: next };
        });
      },

      loadModelsDevCatalog: () => {
        const cached = loadCachedCatalog();
        if (cached) get().setModelsDevCatalog(cached);
      },

      refreshModelsDevCatalog: async (fetchImpl) => {
        // Faz 5: çevrimdışı / katalog yenileme kapalıyken ağ çağrısı yok.
        const st = get();
        if (st.offlineMode || st.disableCatalogRefresh) {
          return st.modelsDevCatalog ?? { fetchedAt: 0, providers: {} };
        }
        const catalog = await fetchModelsDevCatalog(fetchImpl);
        saveCachedCatalog(catalog);
        get().setModelsDevCatalog(catalog);
        return catalog;
      },

      loadLiveCatalog: () => {
        const cached = loadCachedLiveCatalog();
        setActiveLiveCatalog(cached);
        set({ liveCatalog: cached });
      },

      refreshLiveCatalog: async (only, force = false) => {
        // Faz 5: çevrimdışı modda sağlayıcı API'lerine model listesi istenmez.
        const pre = get();
        if (pre.offlineMode || pre.disableCatalogRefresh) return;
        const targets = (only ? [only] : PROVIDER_IDS).filter((p) => !liveInFlight.has(p));
        await Promise.all(
          targets.map(async (p) => {
            const state = get();
            // Anahtarı olmayan sağlayıcıdan model listesi istenmez (ollama hariç).
            if (!hasProviderKey(p, state.apiKeys)) {
              if (only) get().clearLiveCatalog(p);
              return;
            }
            const existing = (state.liveCatalog ?? {})[p];
            // Boot/toplu yenileme: taze listeyi tekrar çekme.
            if (!only && !force && !isLiveStale(existing)) return;
            liveInFlight.add(p);
            set((s) => ({ liveBusy: { ...s.liveBusy, [p]: true } }));
            try {
              const models = await discoverProviderModels(p, {
                apiKey: p === 'ollama' ? '' : state.apiKeys[p],
                baseUrl: state.baseUrlOverride[p] || PROVIDER_DEFS[p].defaultBaseUrl,
                ollamaUrl: state.apiKeys.ollamaUrl,
              });
              if (models.length === 0) {
                throw new Error(t('errors.liveEmpty', { provider: PROVIDER_DEFS[p].label }));
              }
              const current = get().liveCatalog ?? {};
              const next: LiveCatalog = {
                ...current,
                [p]: { fetchedAt: Date.now(), models },
              };
              setActiveLiveCatalog(next);
              saveCachedLiveCatalog(next);
              set((s) => {
                const errors = { ...s.liveErrors };
                delete errors[p];
                return { liveCatalog: next, liveErrors: errors };
              });
            } catch (e) {
              // Eski başarılı liste korunur; yalnız hata durumu yazılır.
              const message = e instanceof Error ? e.message : String(e);
              set((s) => ({ liveErrors: { ...s.liveErrors, [p]: message } }));
            } finally {
              liveInFlight.delete(p);
              set((s) => ({ liveBusy: { ...s.liveBusy, [p]: false } }));
            }
          }),
        );
      },

      clearLiveCatalog: (provider) => {
        const current = get().liveCatalog ?? {};
        if (!(provider in current) && !(provider in get().liveErrors)) return;
        const next: LiveCatalog = { ...current };
        delete next[provider];
        setActiveLiveCatalog(next);
        saveCachedLiveCatalog(next);
        set((s) => {
          const errors = { ...s.liveErrors };
          delete errors[provider];
          return { liveCatalog: next, liveErrors: errors };
        });
      },

      setSummarizerProvider: (p) => set({ summarizerProvider: p }),

      setSummarizerModel: (id) => set({ summarizerModel: id }),

      setShowThinking: (v) => set({ showThinking: v }),

      setCachePrompts: (v) => set({ cachePrompts: v }),

      setMcpServers: (list) => {
        const before = get().mcpServers;
        set({ mcpServers: list });
        // Havuzdaki bağlı sunucu listesi değiştiyse (kaldırma / devre dışı
        // bırakma) stdio alt süreçlerini hemen kapat; aksi hâlde süreç
        // uygulama kapanana kadar açık kalıyordu (`pruneInactiveServers`
        // yalnız sonraki agent isteğinde çalışır).
        const activeIds = new Set(list.filter((s) => s.enabled).map((s) => s.id));
        const changed = before.some((s) => !activeIds.has(s.id));
        if (changed) void pruneMcpPool(activeIds).catch(() => {});
      },

      setMcpEnv: (serverId, env) =>
        set((s) => ({ mcpSecrets: { ...s.mcpSecrets, [serverId]: { ...env } } })),

      clearMcpEnv: (serverId) =>
        set((s) => {
          if (!(serverId in s.mcpSecrets)) return s;
          const next = { ...s.mcpSecrets };
          delete next[serverId];
          return { mcpSecrets: next };
        }),

      setAcpAgents: (list) => set({ acpAgents: list }),

      setAcpEnv: (agentId, env) =>
        set((s) => ({ acpSecrets: { ...s.acpSecrets, [agentId]: { ...env } } })),

      clearAcpEnv: (agentId) =>
        set((s) => {
          if (!(agentId in s.acpSecrets)) return s;
          const next = { ...s.acpSecrets };
          delete next[agentId];
          return { acpSecrets: next };
        }),

      setCustomAllowList: (list) =>
        set({
          customAllowList: [...new Set(list.map((s) => s.trim()).filter(Boolean))],
        }),

      // Kademe geçersiz değerle de çağrılabilir (UI/komut) → normalize et.
      setCommandPolicy: (v) => set({ commandPolicy: normalizeCommandPolicy(v) }),

      setExecTimeoutMs: (ms) =>
        set({
          execTimeoutMs: Math.max(1_000, Math.min(600_000, Math.round(ms || 300_000))),
        }),

      setMcpTimeoutMs: (ms) =>
        set({
          mcpTimeoutMs: Math.max(5_000, Math.min(600_000, Math.round(ms || 120_000))),
        }),

      setAgentMaxSteps: (n) =>
        set({ agentMaxSteps: Math.max(0, Math.min(200, Math.round(n || 0))) }),

      setTeamBudgetTokens: (n) =>
        set({
          teamBudgetTokens: Math.max(0, Math.min(1_000_000_000, Math.round(n || 0))),
        }),

      setTeamBudgetUsd: (n) =>
        set({
          teamBudgetUsd: Math.max(0, Math.min(10_000, Math.round((n || 0) * 10_000) / 10_000)),
        }),

      setAuditEnabled: (v) => set({ auditEnabled: v }),

      setOfflineMode: (v) => {
        set({ offlineMode: v });
        const st = get();
        setCatalogOffline(v || st.disableCatalogRefresh);
      },
      setDisableCatalogRefresh: (v) => {
        set({ disableCatalogRefresh: v });
        const st = get();
        setCatalogOffline(v || st.offlineMode);
      },

      setContrast: (v) => set({ contrast: v }),
      setUiFont: (v) => set({ uiFont: v }),
      setClockFormat: (v) => set({ clockFormat: v }),
      setShowTimestamps: (v) => set({ showTimestamps: v }),
      setSidebarWidth: (px) => set({ sidebarWidth: clampSidebarWidth(px) }),
      setSidebarCollapsed: (v) => set({ sidebarCollapsed: v }),
      setHiddenDockTabs: (tabs) => set({ hiddenDockTabs: normalizeHiddenDockTabs(tabs) }),
      setChatBackground: (v) =>
        set({ chatBackground: normalizeAppearance({ chatBackground: v }).chatBackground }),
      setChatBackgroundColor: (v) =>
        set({
          chatBackgroundColor: normalizeAppearance({ chatBackgroundColor: v }).chatBackgroundColor,
        }),
      setChatBackgroundOpacity: (v) => set({ chatBackgroundOpacity: clampOpacity(v) }),
      setChatBackgroundBlur: (v) => set({ chatBackgroundBlur: clampBlur(v) }),
      setBackgroundImage: (v) => set({ backgroundImage: normalizeBackgroundImage(v) }),
      setMotionLevel: (v) =>
        set({ motionLevel: normalizeAppearance({ motionLevel: v }).motionLevel }),
      setMessageAnimation: (v) =>
        set({ messageAnimation: normalizeAppearance({ messageAnimation: v }).messageAnimation }),
      toggleDockTab: (tab) =>
        set((s) => ({
          hiddenDockTabs: normalizeHiddenDockTabs(
            s.hiddenDockTabs.includes(tab)
              ? s.hiddenDockTabs.filter((x) => x !== tab)
              : [...s.hiddenDockTabs, tab],
          ),
        })),
      setLanguage: (v) => set({ language: v }),
      setAutoUpdateCheck: (v) => set({ autoUpdateCheck: v }),
      setLastUpdateCheck: (ts) => set({ lastUpdateCheck: ts }),
      setIgnoredUpdateVersion: (version) => set({ ignoredUpdateVersion: version }),

      loadFromStore: async () => {
        if (!isTauri()) return;
        const next: Partial<ApiKeys> = {};
        for (const p of PROVIDER_IDS) {
          try {
            const value = await invoke<string>('get_api_key', {
              provider: storeKeyOf(p),
            });
            if (value) next[fieldOf(p)] = value;
          } catch {
            // Tek saglayici hatasi digerlerini engellemez.
          }
        }
        if (Object.keys(next).length > 0) {
          set((s) => ({ apiKeys: { ...s.apiKeys, ...next } }));
        }
        // Özel uç secret'ları: metadata persist'ten gelir, değerler keystore'dan.
        try {
          const secrets: Record<string, string> = {};
          for (const ep of get().customEndpoints) {
            try {
              const value = await invoke<string>('get_api_key', { provider: ep.id });
              if (value) secrets[ep.id] = value;
            } catch {
              // Tek uç hatası diğerlerini engellemez.
            }
          }
          if (Object.keys(secrets).length > 0) {
            set((s) => ({ customSecrets: { ...s.customSecrets, ...secrets } }));
          }
        } catch {
          // Secret yüklenemezse sessiz geç (boot mesajı genel uyarı gösterir).
        }
        // MCP env değerleri: metadata persist'ten gelir, değerler keystore'dan.
        // Anahtar adı `custom_<serverId>` (custom_ öneki keystore kuralına uyar).
        try {
          const envs: Record<string, Record<string, string>> = {};
          for (const srv of get().mcpServers) {
            try {
              const raw = await invoke<string>('get_api_key', { provider: `custom_${srv.id}` });
              if (raw.trim()) {
                const parsed = JSON.parse(raw) as unknown;
                if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                  envs[srv.id] = parsed as Record<string, string>;
                }
              }
            } catch {
              // Tek sunucu hatası diğerlerini engellemez.
            }
          }
          if (Object.keys(envs).length > 0) {
            set((s) => ({ mcpSecrets: { ...s.mcpSecrets, ...envs } }));
          }
        } catch {
          // Sessiz geç.
        }
        // ACP env değerleri: MCP ile aynı `custom_<id>` keystore kuralı.
        try {
          const envs: Record<string, Record<string, string>> = {};
          for (const ag of get().acpAgents) {
            try {
              const raw = await invoke<string>('get_api_key', { provider: `custom_${ag.id}` });
              if (raw.trim()) {
                const parsed = JSON.parse(raw) as unknown;
                if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                  envs[ag.id] = parsed as Record<string, string>;
                }
              }
            } catch {
              // Tek ajan hatası diğerlerini engellemez.
            }
          }
          if (Object.keys(envs).length > 0) {
            set((s) => ({ acpSecrets: { ...s.acpSecrets, ...envs } }));
          }
        } catch {
          // Sessiz geç.
        }
        try {
          const status = await invoke<Record<string, boolean>>('key_status');
          const mapped = { ...EMPTY_STATUS };
          for (const p of PROVIDER_IDS) {
            const k = storeKeyOf(p);
            if (k in status) mapped[p] = !!status[k];
          }
          set({ keyStatus: mapped });
        } catch {
          // Status alinamazsa boot mesaji genel uyari gosterir.
        }
      },

      saveToStore: async () => {
        if (!isTauri()) return;
        const { apiKeys } = get();
        for (const p of PROVIDER_IDS) {
          const value = apiKeys[fieldOf(p)].trim();
          if (!value) continue;
          // Idempotent yazma: degismemis degerin tekrar yazilmasi zararsiz.
          try {
            await invoke('set_api_key', { provider: storeKeyOf(p), key: value });
          } catch {
            // Hata Terminal'e Faz 4'te err satiri olarak yansir; burada yut.
          }
        }
        // Özel uç secret'ları (boş olanlar yazılmaz; silme modal üzerinden).
        const { customSecrets } = get();
        for (const [id, key] of Object.entries(customSecrets)) {
          if (!key.trim()) continue;
          try {
            await invoke('set_api_key', { provider: id, key: key.trim() });
          } catch {
            // Sessiz geç (modal senkronu hatayı ayrıca yönetir).
          }
        }
        // MCP env blob'ları (`custom_<serverId>` adıyla JSON).
        const { mcpSecrets } = get();
        for (const [id, env] of Object.entries(mcpSecrets)) {
          if (Object.keys(env).length === 0) continue;
          try {
            await invoke('set_api_key', { provider: `custom_${id}`, key: JSON.stringify(env) });
          } catch {
            // Sessiz geç.
          }
        }
        // ACP env blob'ları (`custom_<agentId>` adıyla JSON).
        const { acpSecrets } = get();
        for (const [id, env] of Object.entries(acpSecrets)) {
          if (Object.keys(env).length === 0) continue;
          try {
            await invoke('set_api_key', { provider: `custom_${id}`, key: JSON.stringify(env) });
          } catch {
            // Sessiz geç.
          }
        }
      },
    }),
    {
      name: 'macrocode-settings',
      storage: createJSONStorage(() =>
        typeof localStorage !== 'undefined' ? localStorage : noopStorage,
      ),
      // Tauri'de secret'lar duz metin localStorage'a DUSMEZ; sadece
      // keystore + kod ici state'te tutulur. Tarayici-dev'de kolaylik icin saklanir.
      // KURAL: buraya yeni secret alani eklenirse Tauri dalında SIFIRLANMALIDIR
      // (customSecrets dahil — özel uç anahtarları da localStorage'a düşmez).
      // `modelsDevCatalog` ayrı bir localStorage anahtarında tutulur (bkz.
      // `lib/providers/modelsDev.ts` — 500+ model, zustand persist'ine sığmaz).
      partialize: (s) =>
        isTauri()
          ? {
              currentProvider: s.currentProvider,
              currentModel: s.currentModel,
              systemPrompt: s.systemPrompt,
              fontSize: s.fontSize,
              apiKeys: { ...EMPTY_KEYS, ollamaUrl: s.apiKeys.ollamaUrl },
              keyStatus: s.keyStatus,
              disabledProviders: s.disabledProviders,
              baseUrlOverride: s.baseUrlOverride,
              customEndpoints: s.customEndpoints,
              activeEndpointId: s.activeEndpointId,
              customSecrets: {},
              customModels: s.customModels,
              disabledModels: s.disabledModels,
              modelParams: s.modelParams,
              modelThinkingLevels: s.modelThinkingLevels,
              defaultThinkingLevel: s.defaultThinkingLevel,
              thinkingBudgets: s.thinkingBudgets,
              fallbackModel: s.fallbackModel,
              prices: s.prices,
              discovered: s.discovered,
              summarizerProvider: s.summarizerProvider,
              summarizerModel: s.summarizerModel,
              showThinking: s.showThinking,
              cachePrompts: s.cachePrompts,
              mcpServers: s.mcpServers,
              mcpSecrets: {},
              acpAgents: s.acpAgents,
              acpSecrets: {},
              customAllowList: s.customAllowList,
              commandPolicy: s.commandPolicy,
              execTimeoutMs: s.execTimeoutMs,
              mcpTimeoutMs: s.mcpTimeoutMs,
              agentMaxSteps: s.agentMaxSteps,
              teamBudgetTokens: s.teamBudgetTokens,
              teamBudgetUsd: s.teamBudgetUsd,
              auditEnabled: s.auditEnabled,
              contrast: s.contrast,
              uiFont: s.uiFont,
              clockFormat: s.clockFormat,
              showTimestamps: s.showTimestamps,
              sidebarWidth: s.sidebarWidth,
              sidebarCollapsed: s.sidebarCollapsed,
              hiddenDockTabs: s.hiddenDockTabs,
              chatBackground: s.chatBackground,
              chatBackgroundColor: s.chatBackgroundColor,
              chatBackgroundOpacity: s.chatBackgroundOpacity,
              chatBackgroundBlur: s.chatBackgroundBlur,
              backgroundImage: s.backgroundImage,
              motionLevel: s.motionLevel,
              messageAnimation: s.messageAnimation,
              language: s.language,
              autoUpdateCheck: s.autoUpdateCheck,
              lastUpdateCheck: s.lastUpdateCheck,
              ignoredUpdateVersion: s.ignoredUpdateVersion,
              offlineMode: s.offlineMode,
              disableCatalogRefresh: s.disableCatalogRefresh,
            }
          : { ...s, modelsDevCatalog: null, liveCatalog: null, liveErrors: {}, liveBusy: {} },
      /**
       * Kayıtlı `hiddenDockTabs` doğrulanır: eski sürüm değerleri (ör. `git`)
       * veya bozuk kayıtlar dock'u gizli/boş bırakmasın. Görünüm (arka plan +
       * hareket) alanları da normalize edilir; eski kayıtlarda eksik alanlar
       * varsayılanla tamamlanır.
       */
      merge: (persisted, current) => {
        const p = persisted as
          | (Partial<
              Pick<
                SettingsStore,
                | 'hiddenDockTabs'
                | 'chatBackground'
                | 'chatBackgroundColor'
                | 'chatBackgroundOpacity'
                | 'chatBackgroundBlur'
                | 'backgroundImage'
                | 'motionLevel'
                | 'messageAnimation'
                | 'disabledProviders'
              >
            > & { hiddenDockTabs?: unknown; disabledProviders?: unknown })
          | undefined;
        if (!p) return current;
        // Komut kademesi + düşünme ayarları spread'e girmeden ayrılır:
        // eski/bozuk kayıt `unknown` olabilir; ayrı normalleştirilir.
        const {
          commandPolicy: rawCommandPolicy,
          modelParams: rawModelParams,
          modelThinkingLevels: rawThinkingLevels,
          defaultThinkingLevel: rawDefaultThinkingLevel,
          thinkingBudgets: rawThinkingBudgets,
          ...rest
        } = p as typeof p & {
          commandPolicy?: unknown;
          modelParams?: unknown;
          modelThinkingLevels?: unknown;
          defaultThinkingLevel?: unknown;
          thinkingBudgets?: unknown;
        };
        const merged = { ...current, ...rest };
        const migratedThinking = migrateLegacyModelParams(
          rawModelParams,
          rawThinkingLevels,
          Array.isArray(merged.customModels) ? merged.customModels : [],
        );
        merged.modelParams = migratedThinking.modelParams;
        merged.modelThinkingLevels = migratedThinking.modelThinkingLevels;
        merged.defaultThinkingLevel = normalizeThinkingLevel(rawDefaultThinkingLevel) ?? 'medium';
        merged.thinkingBudgets = normalizeThinkingBudgets(rawThinkingBudgets);
        if (p.hiddenDockTabs !== undefined) {
          merged.hiddenDockTabs = normalizeHiddenDockTabs(p.hiddenDockTabs);
        }
        // Bilinmeyen/eski değer güvenli varsayılana (`ask`) düşer; bilinmeyeni
        // `off`'a çevirmek kullanıcıyı sessizce kilitlerdi.
        merged.commandPolicy = normalizeCommandPolicy(rawCommandPolicy);
        // Kapatılan sağlayıcılar: bilinmeyen/eski değerler ayıklanır.
        merged.disabledProviders = normalizeDisabledProviders(p.disabledProviders);
        // Faz 5 (Harness): eksik/bozuk değerler varsayılan (kapalı) olur.
        merged.offlineMode = merged.offlineMode === true;
        merged.disableCatalogRefresh = merged.disableCatalogRefresh === true;
        setCatalogOffline(merged.offlineMode || merged.disableCatalogRefresh);
        // Yalnız görünüm alanları normalize edilir (diğer alanlar olduğu gibi).
        return { ...merged, ...normalizeAppearance(merged) };
      },
    },
  ),
);
