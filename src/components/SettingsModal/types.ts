import type {
  CustomEndpoint,
  CustomModel,
  ModelParams,
  ModelPrice,
  Provider,
  ThinkingBudgets,
  ThinkingLevel,
} from '../../types';
import type { IconName } from '../icons';
import type { TranslationKey } from '../../lib/i18n/locales/tr';
import type { LanguageSetting } from '../../lib/i18n/types';
import type {
  ChatBackgroundColor,
  ChatBackgroundId,
  MessageAnimation,
  MotionLevel,
} from '../../lib/appearance';
import { parseCustomLine } from '../../lib/engine/policy';
import type { CommandPolicy } from '../../lib/engine/types';
import type { DockTab } from '../../store/dock';

export { nextTabIndex } from '../../lib/tabNav';

export type TabId =
  'appearance' | 'providers' | 'models' | 'params' | 'chat' | 'mcp' | 'acp' | 'advanced' | 'about';

/** Bağlantı testi durumu: beklemede / testte / bağlı / geçersiz / ağ hatası. */
export type TestConn = 'idle' | 'testing' | 'ok' | 'invalid' | 'terms' | 'network';

/**
 * Sekme rayı — günlük tercihler önce, teknik/gelişmiş ayarlar sonra.
 * `advanced` sekmesi tehlikeli sayılabilecek araç ayarlarını (shell allowlist,
 * timeout, adım sınırı, denetim) sohbet davranışından ayırır.
 */
export const TABS: { id: TabId; labelKey: TranslationKey; icon: IconName }[] = [
  { id: 'appearance', labelKey: 'settings.tab.appearance', icon: 'globe' },
  { id: 'providers', labelKey: 'settings.tab.providers', icon: 'key' },
  { id: 'models', labelKey: 'settings.tab.models', icon: 'cpu' },
  { id: 'params', labelKey: 'settings.tab.params', icon: 'sliders' },
  { id: 'chat', labelKey: 'settings.tab.chat', icon: 'message' },
  { id: 'mcp', labelKey: 'settings.tab.mcp', icon: 'activity' },
  { id: 'acp', labelKey: 'settings.tab.acp', icon: 'spark' },
  { id: 'advanced', labelKey: 'settings.tab.advanced', icon: 'terminal' },
  { id: 'about', labelKey: 'settings.tab.about', icon: 'info' },
];

/**
 * Maskeli secret alanı durumu.
 * - `value`: kullanıcının yazdığı YENİ değer (boş = dokunulmadı).
 * - `hint`: `key_hint` sonucu (`••••a1b2`) veya boş (kayıt yok).
 * - `deleted`: sil düğmesine basıldı (Kaydet'te keystore'dan silinir).
 */
export interface SecretDraft {
  value: string;
  hint: string;
  deleted: boolean;
}

/** Özel uç kartı taslağı (`key`: liste anahtarı, `id`: kayıtlı uç id'si, yenide ''). */
export interface CustomDraft {
  key: string;
  id: string;
  isNew: boolean;
  name: string;
  baseUrl: string;
  modelsText: string;
  secret: SecretDraft;
  removed: boolean;
}

/** MCP sunucu kartı taslağı (`key`: liste anahtarı, `id`: kayıtlı id, yenide ''). */
export interface McpDraft {
  key: string;
  id: string;
  isNew: boolean;
  name: string;
  transport: 'http' | 'stdio';
  url: string;
  command: string;
  argsText: string;
  /** `ANAHTAR=değer` satırları (değerler keystore'a, adlar ayara). */
  envText: string;
  enabled: boolean;
  /** Virgülle ayrılmış araç adları (boş = tümü). */
  allowedText: string;
  removed: boolean;
}

/** ACP ajan kartı taslağı (`key`: liste anahtarı, `id`: kayıtlı id, yenide ''). */
export interface AcpDraft {
  key: string;
  id: string;
  isNew: boolean;
  name: string;
  command: string;
  argsText: string;
  /** `ANAHTAR=değer` satırları (değerler keystore'a, adlar ayara). */
  envText: string;
  enabled: boolean;
  removed: boolean;
}

export interface Draft {
  /** Anahtar: provider id veya `custom_<slug>` (Ollama URL'si hariç — o düz alan). */
  secrets: Record<string, SecretDraft>;
  /** Kullanıcı tarafından kapatılan sağlayıcılar (anahtar korunur). */
  disabledProviders: Provider[];
  ollamaUrl: string;
  baseUrlOverride: Partial<Record<Provider, string>>;
  customs: CustomDraft[];
  activeEndpointId: string | null;
  currentModel: string;
  customModels: CustomModel[];
  disabledModels: string[];
  modelParams: Record<string, ModelParams>;
  /** Model bazlı varsayılan düşünme düzeyi (`provider/modelId`). */
  modelThinkingLevels: Record<string, ThinkingLevel>;
  defaultThinkingLevel: ThinkingLevel;
  thinkingBudgets: ThinkingBudgets;
  fallbackModel: string;
  prices: Record<string, ModelPrice>;
  systemPrompt: string;
  fontSize: number;
  summarizerProvider: Provider | '';
  summarizerModel: string;
  showThinking: boolean;
  /** Faz 11: prompt önbelleği. */
  cachePrompts: boolean;
  mcps: McpDraft[];
  /** ACP ajan tanımları (harici kodlama ajanı süreçleri). */
  acps: AcpDraft[];
  customAllowList: string[];
  /** Komut çalıştırma kademesi (global izin ekseni). */
  commandPolicy: CommandPolicy;
  /** P0.2: exec genel timeout üst sınırı (ms). */
  execTimeoutMs: number;
  /** MCP boşta kalma timeout'u (ms); progress bildirimi sıfırlar. */
  mcpTimeoutMs: number;
  /** Agent adım sınırı: 0 = sınırsız, 1–200 = güvenlik sönümü. */
  agentMaxSteps: number;
  teamBudgetTokens: number;
  teamBudgetUsd: number;
  auditEnabled: boolean;
  /** Faz 5 (Harness): yalnızca model endpoint'i modu. */
  offlineMode: boolean;
  /** Faz 5 (Harness): katalog yenilemesini kapat. */
  disableCatalogRefresh: boolean;
  /** Görünüm: yüksek kontrast paleti. */
  contrast: 'normal' | 'high';
  /** Görünüm: arayüz kabuğu fontu. */
  uiFont: 'mono' | 'inter';
  /** Görünüm: saat biçimi. */
  clockFormat: '24h' | '12h';
  /** Görünüm: terminalde zaman damgası gösterilsin mi. */
  showTimestamps: boolean;
  /** Görünüm: sağ panelde gizlenen sekmeler (boş = tümü görünür). */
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
}

/** Keşfedilen MCP aracı (ad + kısa açıklama). */

export interface McpToolInfo {
  name: string;
  description?: string;
  /** Faz A: aracın şemasının tahmini token maliyeti (chars/4). */
  tokens?: number;
}

/** MCP keşif sonucu (ayar ekranı). */
export interface McpDiscovery {
  count: number;
  error: string | null;
  busy: boolean;
  /** Keşfedilen araçlar (listeden izin seçimi için). */
  tools: McpToolInfo[];
  /**
   * Faz A: sunucunun araç şemalarının toplam tahmini token maliyeti.
   * "Bu sunucu her istekte ne kadar bağlam yiyor" sorusunun cevabı.
   */
  tokens?: number;
}

/** `ANAHTAR=değer` metnini kayda çevirir (boş/geçersiz satırlar atlanır). */
export function parseEnvText(text: string): { keys: string[]; values: Record<string, string> } {
  const values: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const eq = t.indexOf('=');
    if (eq <= 0) continue;
    const k = t.slice(0, eq).trim();
    const v = t.slice(eq + 1).trim();
    if (!k || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) continue;
    values[k] = v;
  }
  return { keys: Object.keys(values), values };
}

/** Kayıtlı env adlarını + bellek değerlerini metne çevirir. */
export function serializeEnv(keys: string[], values: Record<string, string>): string {
  return keys.map((k) => `${k}=${values[k] ?? ''}`).join('\n');
}

/**
 * Shell allowlist'teki **geçersiz satırları** döndürür.
 *
 * Kural motorla aynıdır (`engine/policy.ts` → `parseCustomLine`): `rm`,
 * yorum satırları ve geçersiz komut adları yok sayılır. Boş satırlar
 * sorun değildir.
 */
export function allowListIssues(lines: string[]): string[] {
  const bad: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    if (!parseCustomLine(line)) bad.push(trimmed);
  }
  return bad;
}

/**
 * `ANAHTAR=değer` metninde **değerleri gizler** (anahtar adları korunur).
 * Secret'lar ekranda düz metin görünmesin diye kullanılır.
 */
export function maskEnvText(text: string): string {
  return text
    .split('\n')
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) return line;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) return line;
      const key = trimmed.slice(0, eq).trim();
      const value = trimmed.slice(eq + 1).trim();
      if (!key || !value) return line;
      return `${key}=${'•'.repeat(Math.min(8, value.length))}`;
    })
    .join('\n');
}

/**
 * Sekme rayında klavye navigasyonu.
 *
 * ↑↓ / ←→ bir sonraki/önceki sekmeye, `Home` başa, `End` sona gider.
 * İş yoksa `-1` döner (ör. `Tab`, `Enter` gibi tuşlar).
 *
 * Uygulama: `src/lib/tabNav.ts` (hem sekme rayı hem segmented kontrol kullanır).
 */

/** Ziyaret edilen sekme listesine yeni bir sekme ekler (tekrar eklemez). */
export function mergeVisited(visited: TabId[], id: TabId): TabId[] {
  return visited.includes(id) ? visited : [...visited, id];
}

export function emptySecret(): SecretDraft {
  return { value: '', hint: '', deleted: false };
}

/** Tarayıcı-dev ipucu: bellekten son 4 haneyi maskeler (Tauri'de `key_hint` kullanılır). */
export function maskLast4(key: string): string {
  const t = key.trim();
  if (!t) return '';
  if (t.length <= 4) return '••••';
  return `••••${t.slice(-4)}`;
}

/** Kaydet sonrası bu alanda anahtar VAR sayılır mı (girdi veya ipucu, silinmedikçe). */
export function secretHasValue(s: SecretDraft): boolean {
  return !s.deleted && (s.value.trim().length > 0 || s.hint.length > 0);
}

/** Hangi `Draft` alanlarının hangi sekmede gösterildiği (dirty rozeti için). */
const TAB_FIELDS: Record<TabId, (keyof Draft)[]> = {
  appearance: [
    'fontSize',
    'contrast',
    'uiFont',
    'clockFormat',
    'showTimestamps',
    'hiddenDockTabs',
    'chatBackground',
    'chatBackgroundColor',
    'chatBackgroundOpacity',
    'chatBackgroundBlur',
    'backgroundImage',
    'motionLevel',
    'messageAnimation',
    'language',
  ],
  providers: [
    'secrets',
    'disabledProviders',
    'ollamaUrl',
    'baseUrlOverride',
    'customs',
    'activeEndpointId',
  ],
  models: ['currentModel', 'customModels', 'disabledModels'],
  params: [
    'modelParams',
    'modelThinkingLevels',
    'defaultThinkingLevel',
    'thinkingBudgets',
    'fallbackModel',
    'prices',
  ],
  chat: ['systemPrompt', 'summarizerProvider', 'summarizerModel', 'showThinking', 'cachePrompts'],
  mcp: ['mcps', 'mcpTimeoutMs'],
  acp: ['acps'],
  advanced: [
    'commandPolicy',
    'customAllowList',
    'execTimeoutMs',
    'agentMaxSteps',
    'auditEnabled',
    'offlineMode',
    'disableCatalogRefresh',
  ],
  about: [],
};

/**
 * Taslak ile başlangıç durumu arasında fark olan sekmeleri döndürür.
 *
 * Tek geçişte tüm sekmeler için karşılaştırma yapılır; `dirty` göstergesi ve
 * sekme başına nokta aynı sonuçtan beslenir.
 */
export function dirtyTabs(draft: Draft, initial: Draft): TabId[] {
  const changed: TabId[] = [];
  for (const id of Object.keys(TAB_FIELDS) as TabId[]) {
    const fields = TAB_FIELDS[id];
    if (fields.some((f) => JSON.stringify(draft[f]) !== JSON.stringify(initial[f]))) {
      changed.push(id);
    }
  }
  return changed;
}

/** Arama sonucu tıklanınca sekme içi alt panellerin geçmesi gereken olay. */
export const SETTINGS_FOCUS_EVENT = 'macrocode:settings-focus';

export interface SettingsFocusDetail {
  tab: TabId;
  id: string;
}

const LAST_TAB_KEY = 'macrocode.settings.lastTab';

/** Son açık sekmeyi hatırla (geçersiz/eski değer → varsayılan). */
export function loadLastTab(): TabId {
  try {
    if (typeof localStorage === 'undefined') return 'providers';
    const raw = localStorage.getItem(LAST_TAB_KEY);
    return TABS.some((tb) => tb.id === raw) ? (raw as TabId) : 'providers';
  } catch {
    return 'providers';
  }
}

export function saveLastTab(id: TabId): void {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(LAST_TAB_KEY, id);
  } catch {
    // Depolama kapalıysa sekme hatırlama sessizce devre dışı kalır.
  }
}

export type { CustomEndpoint };
