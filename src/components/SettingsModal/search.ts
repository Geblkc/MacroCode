import type { TFn } from '../../lib/i18n';
import type { TranslationKey } from '../../lib/i18n/locales/tr';
import type { TabId } from './types';

/** Arama dizinindeki tek bir ayar/section kaydı. */
export interface SettingEntry {
  /** Benzersiz kayıt anahtarı. */
  id: string;
  /** Hangi sekmede gösterilir. */
  tab: TabId;
  /** Sonuç listesinde görünen etiket (mevcut bir çeviri anahtarı). */
  labelKey: TranslationKey;
  /** Eş anlamlılar / alan adları (dil bağımsız: "api key", "timeout"…). */
  keywords: string[];
  /** Kaydırılıp vurgulanacak DOM elemanının id'si. */
  anchor: string;
}

/**
 * Ayar arama dizini.
 *
 * Sekme etiketi araması yerine gerçek ayarları arar: her kayıt bir bölüme
 * veya alana işaret eder. Etiketler mevcut çeviri anahtarlarından gelir;
 * anahtar kelimeler hem Türkçe hem İngilizce girilir.
 */
export const SETTING_ENTRIES: SettingEntry[] = [
  // ── Genel (Görünüm & Dil) ──
  {
    id: 'appearance.view',
    tab: 'appearance',
    labelKey: 'settings.appearance.viewSection',
    keywords: ['appearance', 'görünüm', 'font size', 'yazı boyutu', 'size', 'boyut', 'theme'],
    anchor: 'setting-appearance-view',
  },
  {
    id: 'appearance.contrast',
    tab: 'appearance',
    labelKey: 'settings.appearance.highContrast',
    keywords: ['contrast', 'kontrast', 'high contrast', 'yüksek kontrast', 'erişilebilirlik'],
    anchor: 'setting-contrast',
  },
  {
    id: 'appearance.uifont',
    tab: 'appearance',
    labelKey: 'settings.appearance.uiFont',
    keywords: ['font', 'typeface', 'inter', 'mono', 'jetbrains', 'yazı tipi', 'font ailesi'],
    anchor: 'setting-uifont',
  },
  {
    id: 'appearance.clock',
    tab: 'appearance',
    labelKey: 'settings.appearance.clockFormat',
    keywords: ['clock', 'time', 'saat', '12h', '24h', 'saat biçimi'],
    anchor: 'setting-clock',
  },
  {
    id: 'appearance.timestamps',
    tab: 'appearance',
    labelKey: 'settings.appearance.timestamps',
    keywords: ['timestamp', 'zaman damgası', 'saat', 'time'],
    anchor: 'setting-timestamps',
  },
  {
    id: 'appearance.background',
    tab: 'appearance',
    labelKey: 'settings.appearance.backgroundSection',
    keywords: [
      'background',
      'arka plan',
      'wallpaper',
      'duvar kağıdı',
      'desen',
      'pattern',
      'grid',
      'ızgara',
      'dots',
      'nokta',
      'aurora',
      'neon',
      'gradient',
      'gradyan',
      'opacity',
      'opaklık',
      'blur',
      'bulanıklık',
    ],
    anchor: 'setting-chat-background',
  },
  {
    id: 'appearance.bgImage',
    tab: 'appearance',
    labelKey: 'settings.appearance.bgImageUpload',
    keywords: [
      'image',
      'görsel',
      'resim',
      'upload',
      'yükle',
      'background image',
      'arka plan resmi',
      'wallpaper',
    ],
    anchor: 'setting-bg-image',
  },
  {
    id: 'appearance.motion',
    tab: 'appearance',
    labelKey: 'settings.appearance.motionSection',
    keywords: [
      'motion',
      'hareket',
      'animation',
      'animasyon',
      'reduce motion',
      'hareketi azalt',
      'speed',
      'hız',
    ],
    anchor: 'setting-motion',
  },
  {
    id: 'appearance.msgAnim',
    tab: 'appearance',
    labelKey: 'settings.appearance.msgAnim',
    keywords: [
      'message animation',
      'mesaj animasyonu',
      'entrance',
      'giriş',
      'fade',
      'slide',
      'rise',
    ],
    anchor: 'setting-msg-anim',
  },
  {
    id: 'appearance.dockTabs',
    tab: 'appearance',
    labelKey: 'settings.appearance.dockSection',
    keywords: [
      'dock',
      'right panel',
      'sağ panel',
      'panel',
      'tabs',
      'sekmeler',
      'context',
      'bağlam',
      'hide',
      'gizle',
    ],
    anchor: 'setting-dock-tabs',
  },
  {
    id: 'appearance.language',
    tab: 'appearance',
    labelKey: 'settings.appearance.langSection',
    keywords: ['language', 'dil', 'locale', 'türkçe', 'english', 'deutsch', 'interface'],
    anchor: 'setting-language',
  },
  // ── Sağlayıcılar ──
  {
    id: 'providers.cloud',
    tab: 'providers',
    labelKey: 'settings.providers.cloudSection',
    keywords: [
      'api key',
      'api anahtarı',
      'key',
      'anahtar',
      'openai',
      'anthropic',
      'gemini',
      'byok',
      'provider',
    ],
    anchor: 'setting-cloud',
  },
  {
    id: 'providers.disabled',
    tab: 'providers',
    labelKey: 'settings.providers.disabledSection',
    keywords: ['disable', 'kapat', 'disabled', 'kapalı', 'provider', 'sağlayıcı', 'toggle'],
    anchor: 'setting-disabled',
  },
  {
    id: 'providers.local',
    tab: 'providers',
    labelKey: 'settings.providers.localSection',
    keywords: ['ollama', 'local', 'yerel', 'localhost', 'server', 'sunucu'],
    anchor: 'setting-local',
  },
  {
    id: 'providers.baseurl',
    tab: 'providers',
    labelKey: 'settings.providers.customUrl',
    keywords: ['base url', 'baseurl', 'endpoint', 'proxy', 'openrouter', 'lm studio', 'url'],
    anchor: 'setting-baseurl',
  },
  {
    id: 'providers.custom',
    tab: 'providers',
    labelKey: 'settings.providers.customSection',
    keywords: ['custom provider', 'özel sağlayıcı', 'özel uç', 'endpoint', 'openai compatible'],
    anchor: 'setting-custom',
  },
  // ── Modeller ──
  {
    id: 'models.default',
    tab: 'models',
    labelKey: 'settings.models.default',
    keywords: ['default model', 'varsayılan model', 'model', 'active model', 'aktif model'],
    anchor: 'setting-default-model',
  },
  {
    id: 'models.live',
    tab: 'models',
    labelKey: 'settings.models.liveSection',
    keywords: [
      'live catalog',
      'canlı katalog',
      'models',
      'modeller',
      'refresh',
      'yenile',
      'discover',
      'keşif',
    ],
    anchor: 'setting-live',
  },
  {
    id: 'models.add',
    tab: 'models',
    labelKey: 'settings.models.addCustom',
    keywords: ['add model', 'model ekle', 'custom model', 'özel model', 'manual', 'elle'],
    anchor: 'setting-add-model',
  },
  // ── Parametreler ──
  {
    id: 'params.model',
    tab: 'params',
    labelKey: 'settings.params.modelSection',
    keywords: [
      'temperature',
      'top_p',
      'top p',
      'max tokens',
      'maxTokens',
      'thinking',
      'düşünme',
      'reasoning',
      'parameters',
      'parametreler',
    ],
    anchor: 'setting-params-model',
  },
  {
    id: 'params.fallback',
    tab: 'params',
    labelKey: 'settings.params.fallback',
    keywords: ['fallback', 'yedek', 'yedek model', 'backup'],
    anchor: 'setting-fallback',
  },
  {
    id: 'params.prices',
    tab: 'params',
    labelKey: 'settings.params.priceSection',
    keywords: ['price', 'pricing', 'fiyat', 'fiyatlar', 'cost', 'maliyet', 'usd', 'token'],
    anchor: 'setting-prices',
  },
  // ── Sohbet ──
  {
    id: 'chat.behavior',
    tab: 'chat',
    labelKey: 'settings.chat.behaviorSection',
    keywords: ['chat', 'sohbet', 'behavior', 'davranış'],
    anchor: 'setting-behavior',
  },
  {
    id: 'chat.systemPrompt',
    tab: 'chat',
    labelKey: 'settings.chat.systemPrompt',
    keywords: ['system prompt', 'sistem promptu', 'prompt', 'instructions', 'talimat'],
    anchor: 'setting-systemPrompt',
  },
  {
    id: 'chat.summarizer',
    tab: 'chat',
    labelKey: 'settings.chat.summarizerModel',
    keywords: ['summarizer', 'özetleyici', 'compaction', 'özet', 'summary'],
    anchor: 'setting-summarizer',
  },
  {
    id: 'chat.answer',
    tab: 'chat',
    labelKey: 'settings.chat.answerSection',
    keywords: ['answer', 'cevap', 'thinking', 'düşünme', 'cache', 'önbellek'],
    anchor: 'setting-answer',
  },
  {
    id: 'chat.thinking',
    tab: 'chat',
    labelKey: 'settings.chat.thinkingBlock',
    keywords: ['thinking', 'düşünme', 'reasoning', 'show thinking', 'gizle', 'göster'],
    anchor: 'setting-thinking',
  },
  {
    id: 'chat.cache',
    tab: 'chat',
    labelKey: 'settings.chat.cachePrompts',
    keywords: ['prompt cache', 'prompt önbelleği', 'cache', 'önbellek'],
    anchor: 'setting-cache',
  },
  // ── MCP ──
  {
    id: 'mcp.section',
    tab: 'mcp',
    labelKey: 'settings.mcp.section',
    keywords: ['mcp', 'server', 'sunucu', 'tool', 'araç', 'stdio', 'http', 'timeout'],
    anchor: 'setting-mcp',
  },
  // ── ACP ──
  {
    id: 'acp.section',
    tab: 'acp',
    labelKey: 'settings.acp.section',
    keywords: ['acp', 'agent client protocol', 'agent', 'ajan', 'external agent', 'harici ajan'],
    anchor: 'setting-acp',
  },
  // ── Gelişmiş ──
  {
    id: 'adv.commandPolicy',
    tab: 'advanced',
    labelKey: 'commandPolicy.title',
    keywords: [
      'command policy',
      'komut kademesi',
      'permissions',
      'izin',
      'off',
      'readonly',
      'ask',
      'auto',
      'full',
      'all',
      'yolo',
      'tümüne izin ver',
      'shell',
    ],
    anchor: 'setting-commandPolicy',
  },
  {
    id: 'adv.allowlist',
    tab: 'advanced',
    labelKey: 'settings.chat.allowList',
    keywords: ['allowlist', 'allow list', 'izin listesi', 'shell', 'command', 'komut', 'policy'],
    anchor: 'setting-allowlist',
  },
  {
    id: 'adv.execTimeout',
    tab: 'advanced',
    labelKey: 'settings.chat.execTimeout',
    keywords: ['timeout', 'exec', 'shell', 'zaman aşımı', 'süre', 'seconds'],
    anchor: 'setting-execTimeout',
  },
  {
    id: 'adv.maxSteps',
    tab: 'advanced',
    labelKey: 'settings.chat.agentMaxSteps',
    keywords: ['agent', 'steps', 'adım', 'max steps', 'limit', 'sınır'],
    anchor: 'setting-maxSteps',
  },
  {
    id: 'adv.audit',
    tab: 'advanced',
    labelKey: 'settings.chat.audit',
    keywords: ['audit', 'denetim', 'log', 'kayıt', 'security', 'güvenlik'],
    anchor: 'setting-audit',
  },
  // ── Hakkında ──
  {
    id: 'about.app',
    tab: 'about',
    labelKey: 'settings.about.version',
    keywords: ['about', 'hakkında', 'version', 'sürüm', 'license', 'lisans', 'source', 'kaynak'],
    anchor: 'setting-about',
  },
  {
    id: 'about.update',
    tab: 'about',
    labelKey: 'update.title',
    keywords: ['update', 'güncelleme', 'güncelle', 'upgrade', 'version', 'sürüm'],
    anchor: 'setting-update',
  },
];

/** Aksan/Tr karakterlerinden bağımsız küçük harfe indirger. */
function fold(s: string): string {
  return s
    .toLocaleLowerCase()
    .replace(/ı/g, 'i')
    .replace(/ş/g, 's')
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

/**
 * Sorguya uyan ayarları döndürür.
 *
 * Eşleşme, çevrilmiş etikette veya kayıt anahtar kelimelerinde aranır
 * (büyük/küçük harf ve Türkçe karakter katlaması ile). Boş sorgu → `[]`.
 */
export function searchSettings(query: string, t: TFn, limit = 12): SettingEntry[] {
  const q = fold(query.trim());
  if (!q) return [];
  const hits: SettingEntry[] = [];
  for (const entry of SETTING_ENTRIES) {
    const label = fold(t(entry.labelKey));
    const match = label.includes(q) || entry.keywords.some((k) => fold(k).includes(q));
    if (match) {
      hits.push(entry);
      if (hits.length >= limit) break;
    }
  }
  return hits;
}
