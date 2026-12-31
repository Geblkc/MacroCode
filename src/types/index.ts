import type { TeamTask } from '../lib/engine/teamTasks';

export type Provider =
  | 'anthropic'
  | 'openai'
  | 'gemini'
  | 'ollama'
  | 'openrouter'
  | 'deepseek'
  | 'xai'
  | 'minimax'
  | 'moonshotai'
  | 'zhipuai'
  | 'nvidia'
  | 'evren'
  | 'githubcopilot'
  | 'abacus'
  | 'alibaba'
  | 'bedrock'
  | 'cloudflare'
  | 'commandcode'
  | 'deepinfra'
  | 'huggingface'
  | 'kilogateway'
  | 'meta'
  | 'mistral'
  | 'vercel'
  | 'opencode';

export type ProviderId = Provider;

export interface ModelCapabilities {
  tools: boolean;
  vision: boolean;
  reasoning: boolean;
}

export type Model = {
  id: string;
  name: string;
  provider: Provider;
  contextWindow: number;
  supportsVision: boolean;
  maxOutput: number;
  capabilities: ModelCapabilities;
  /** models.dev kataloğundan gelen opsiyonel metadata (katalog yoksa boş). */
  description?: string;
  /** Model ailesi (ör. "claude", "gemini") — UI gruplaması için. */
  family?: string;
  /** Yayın tarihi (YYYY-MM-DD). */
  releaseDate?: string;
  /** Eğitim veri kesim tarihi. */
  knowledge?: string;
  /** Giriş/çıkış modaliteleri (text, image, audio, pdf, video). */
  modalities?: CatalogModalities;
  /** Düşünme (reasoning) seçenekleri: toggle / effort / budget_tokens. */
  reasoningOptions?: ReasoningOption[];
  /** Kanonik düşünme düzeyi → sağlayıcı değeri eşlemesi (null = gizli). */
  thinkingLevelMap?: ThinkingLevelMap;
  /** Yapılandırılmış çıktı (JSON schema) desteği. */
  structuredOutput?: boolean;
  /** Açık ağırlık (open weights) modeli mi. */
  openWeights?: boolean;
  /** Katalog fiyatı — `settings.prices` bunu ezebilir (elle girilen kazanır). */
  catalogPrice?: ModelPrice;
};

export interface ProviderDefinition {
  id: Provider;
  label: string;
  /** api-key: secret gerekir · url: yerel URL (ollama) */
  auth: 'api-key' | 'url';
  placeholder: string;
  defaultModel: string;
  defaultBaseUrl?: string;
  /** false ise anahtar yokluğu hata üretmez (ollama). */
  needsKey: boolean;
  /** OpenAI-compatible chat/completions tabanlı mı (tool mapping reuse). */
  openAICompatible: boolean;
  /** API anahtarı alınacak konsol bağlantısı (ayarlarda "Anahtar al" butonu). */
  keyUrl?: string;
  /** Konsol sayfasının adı ("Anahtar al" ipucu metni için). */
  keyUrlLabel?: string;
}

export type Message = {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: number;
  model?: string;
  provider?: Provider;
  tokens?: {
    input: number;
    output: number;
    reasoning?: number;
    cacheRead?: number;
    cacheWrite?: number;
  };
  /**
   * Son API isteğinin bağlam boyutu (girdi + çıktı).
   * Agent turlarında `tokens` tur boyunca **kümülatiftir**; bağlam göstergesi
   * bu alanı kullanır (yoksa yaklaşık geçmiş token'ına düşülür).
   */
  lastRequest?: { input: number; output: number };
  /**
   * Ekli görseller. Faz 10: bellekte/kalıcı kayıtta `img:<hash>` **referansı**
   * tutulur; data URL yalnız görüntülenirken/sağlayıcıya gönderilirken/JSON
   * yedeğinde geçici çözülür (`lib/imageDepot.ts`). Sadece user mesajlarında dolar.
   */
  images?: string[];
  /** Faz 4: reasoning/thinking metni (dim blokta gösterilir). */
  reasoning?: string;
  /** Faz 4: imzalı thinking blokları (Anthropic geri gönderimi için). */
  thinking?: Array<{ thinking: string; signature: string }>;
  /** Faz 1 (K5): assistant mesajının tool çağrıları. */
  toolCalls?: Array<{
    id: string;
    name: string;
    args: Record<string, unknown>;
    /** Çağrının yapıldığı an (kronolojik yerleşim ve süre ölçümü için). */
    ts?: number;
  }>;
  /** Faz 1 (K5): tool sonucu mesajının bağlı olduğu çağrı (system rolünde saklanır). */
  toolCallId?: string;
  toolName?: string;
  isError?: boolean;
  /**
   * Takım çalışması: mesajı üreten ajanın kimliği/adı ve run kimliği.
   * Tek ajanlı eski oturumlarda boştur (lead ajan kabul edilir).
   */
  agentId?: string;
  agentName?: string;
  runId?: string;
};

/**
 * Faz 12 B.6 — kalıcı compaction özeti.
 *
 * Otomatik compaction özeti transcript'e **yazılmaz** (görünüm bozulmasın diye),
 * ama oturum yeniden başlatıldığında kaybolursa uzun ajan oturumu tam bağlamı
 * yeniden kurar ve **tekrar özetleme** (LLM çağrısı + maliyet) yapar. Bu kayıt
 * özeti ve kapsanan mesaj id'lerini saklar → yeniden başlatma sonrası aynı
 * sıkıştırılmış bağlam kullanılır.
 */
export type SessionCompaction = {
  /** Özetleme anı (epoch ms). */
  at: number;
  /** Özetlenmiş geçmiş (özet mesajı + korunan mesajlar). */
  items: Array<{
    role: string;
    content: string;
    id?: string;
    ts?: number;
    toolCallId?: string;
    toolName?: string;
    isError?: boolean;
  }>;
  /** Özete dahil edilen mesajların id'leri. */
  coveredIds?: string[];
};

export type AgentMode = 'build' | 'plan' | 'ask';

/**
 * Takım ajanı profili.
 *
 * Faz 1 kapsamı: worker'lar varsayılan olarak **salt-okunur** çalışır
 * (`mode: plan | ask`). Faz 2 ile `write: true` seçilen worker'lar `build`
 * modunda çalışabilir; yazmaları çalışma alanı kilidiyle sıraya girer.
 * Koordinatör (lead) oturumun kendi provider/model'iyle çalışır; worker'lar
 * farklı sağlayıcı/modellerden seçilebilir. Yazma yetkisi Faz 2'de ayrı
 * bir kilit mekanizmasıyla açılacaktır.
 */
export interface AgentProfile {
  /** Takım içinde benzersiz kimlik (mesaj etiketleri ve tool argümanları). */
  id: string;
  /** Kullanıcıya gösterilen ad. */
  name: string;
  provider: Provider;
  model: string;
  /**
   * Worker modu: `plan`/`ask` salt-okunur, `build` yazabilir.
   * `write: true` olmadan `build` kabul edilmez (normalize `ask`e düşürür).
   */
  mode: AgentMode;
  /**
   * Rol: `verifier` ise bu profil yalnız doğrulama yapar — salt-okunur
   * zorunludur (`write` normalize'da düşürülür), takımda en fazla bir tane
   * tutulabilir. Yoksa/`worker` ise olağan çalışan profili.
   */
  role?: 'verifier';
  /**
   * Faz 2: worker yazma yetkisi. Geçerli olduğu onay modları `team.ts`
   * `workerWriteAllowed` içinde tek kaynakta tanımlıdır: `auto-edit` (onaysız)
   * ve `manual` (koordinatörün `delegate` çağrısı onay kartına düşer, yani
   * kullanıcının onayı yazma iznidir) açık; `auto-read` salt-okunur keşif
   * modu olduğu için kapalı. Yazma çağrıları çalışma alanı kilidiyle sıraya girer.
   */
  write?: boolean;
  /**
   * A2: yazma kapsamı — worker yalnız bu yollar (ve altları) içinde yazabilir.
   * Boş/`undefined` = kökün tamamı (geriye uyumlu). `write: true` olmadan
   * anlamsızdır; kapsam dışı çağrı onayla da geçmez (`writeScope.ts`).
   */
  writePaths?: string[];
  /**
   * P1 — harici ACP ajanı (Agent Client Protocol) bu worker olarak koşar.
   * Doluysa worker kendi provider stream'i yerine `settings.acpAgents`
   * içindeki süreci başlatır (salt-okunur; `provider`/`model` yalnız etiket).
   */
  acpAgentId?: string;
  /** Role özel ek talimat (opsiyonel). */
  systemPrompt?: string;
}

/**
 * A3 — yazan worker'ların çalışma alanı stratejisi.
 *
 * - `shared` (varsayılan): tüm ajanlar aynı kökte yazar; yazmalar dosya
 *   bazlı kilitle sıraya girer ve aynı dosyaya çıkan iki yazma görevi
 *   reddedilir (Faz 2 davranışı).
 * - `worktree`: her yazma worker'ı kendi git worktree'sinde (ayrı dalda)
 *   koşar; değişiklikler dalda commit'lenir ve koordinatör `merge_worker`
 *   aracıyla (kullanıcı onayıyla, atomic) birleştirir. Aynı dosyaya yazan
 *   görevler paralel koşabilir — çakışma merge anında görünür.
 */
export type TeamIsolation = 'shared' | 'worktree';

/**
 * Oturuma bağlı takım tanımı. `profiles` boşsa oturum tek ajan gibi çalışır.
 * Kalıcılık: `Session.team` alanı SQLite'taki oturum JSON'u ile birlikte yazılır.
 */
export interface TeamSpec {
  profiles: AgentProfile[];
  /** A3: yazma izolasyonu. Yoksa `shared` (kilit modu). Yalnız yazan profil varsa anlamlıdır. */
  isolation?: TeamIsolation;
}

export type Session = {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  messages: Message[];
  provider: Provider;
  model: string;
  systemPrompt: string;
  /** Agent çalışma modu: build (inşa/kodlama), plan (analiz/planlama), ask (danışma/soru-cevap). */
  agentMode?: AgentMode;
  /** Faz 1: oturumun takım tanımı (farklı sağlayıcı/modellerle salt-okunur worker'lar). */
  team?: TeamSpec;
  /** Oturumun düşünme düzeyi; yoksa model/global varsayılandan türetilir. */
  thinkingLevel?: ThinkingLevel;
  /** P1: koordinatörün paylaşılan görev panosu (görevler + bağımlılıklar). */
  teamTasks?: TeamTask[];
  /** Faz 12 B.6: kalıcı compaction özeti (yoksa otomatik compaction yok). */
  compaction?: SessionCompaction;
  /**
   * Oturumun bağlı olduğu workspace kökü (kanonik: `lib/workspaceScope.ts`
   * → `normalizeScope`). Bir klasörde çalışırken yalnız o kapsamdaki
   * sohbetler listelenir; sohbetler başka klasörlere sızmaz.
   *
   * - **Alan yoksa** oturum "klasörsüz" (genel) kovadadır (`UNSCOPED = ''`):
   *   workspace özelliğinden önce açılmış eski sohbetler ve içe aktarılan
   *   eski yedekler buraya düşer. Otomatik damgalama YAPILMAZ — kullanıcı
   *   Oturum geçmişinden elle taşır (sohbet sessizce bir klasöre kilitlenmez).
   * - Kapsam yalnızca **görünüm ve çalıştırma kapıları** içindir; kalıcılık
   *   katmanı her zaman tüm oturumları yazar (bkz. `lib/db.ts`).
   */
  workspace?: string;
  /**
   * Arşivleme zamanı (epoch ms). Varlığında oturum arşivdedir: sidebar'da
   * gösterilmez, aktif olamaz; Oturum geçmişi ekranından geri yüklenebilir.
   */
  deletedAt?: number;
  /**
   * Faz 11 (P2-13): arşiv oturumunun gövdesi bellekte yoktur; yalnız metadata
   * + `messageCount` + `preview` tutulur. Gövde geri yüklemede DB'den çekilir
   * (`lib/sessionArchive.ts`, `lib/db.ts → loadSessionBodyFromDb`).
   */
  bodyUnloaded?: boolean;
  /** Gövde bellekte değilken mesaj sayısı (arşiv listesi için). */
  messageCount?: number;
  /** Gövde bellekte değilken ilk kullanıcı mesajı önizlemesi (≤100 karakter). */
  preview?: string;
};

export type ApiKeys = {
  anthropic: string;
  openai: string;
  gemini: string;
  ollamaUrl: string;
  openrouter: string;
  deepseek: string;
  xai: string;
  minimax: string;
  moonshotai: string;
  zhipuai: string;
  nvidia: string;
  evren: string;
  githubcopilot: string;
  abacus: string;
  alibaba: string;
  bedrock: string;
  cloudflare: string;
  commandcode: string;
  deepinfra: string;
  huggingface: string;
  kilogateway: string;
  meta: string;
  mistral: string;
  vercel: string;
  opencode: string;
};

export type LineType = 'user' | 'ai' | 'sys' | 'err' | 'warn';

export type CodeBlock = {
  lang: string;
  code: string;
};

export type TerminalLine = {
  id: string;
  type: LineType;
  content: string;
  isStreaming?: boolean;
  codeBlocks?: CodeBlock[];
  /** /help grup başlığı gibi vurgulu sistem satırları. */
  emphasis?: boolean;
};

/**
 * Yapılandırılmış araç çağrısı bilgisi (görsel kart için).
 * `status`: 'run' (çağrıldı) → 'ok' | 'err' (sonuç geldi).
 */
export type ToolEvent = {
  /** Araç çağrısının id'si (çağrı + sonuç eşleşmesi için). */
  id: string;
  /** Araç adı (read_file, exec, todo, ...). */
  name: string;
  /** Argüman önizlemesi (tek satır). */
  args: string;
  /** Kullanıcıya gösterilen asıl hedef (yol, komut, desen…). */
  target?: string;
  /** Onay bekleyen araç (kart "çalışıyor" yerine "onay bekleniyor" gösterir). */
  awaitingApproval?: boolean;
  status: 'run' | 'ok' | 'err';
  /** Araç çıktısı (sonuç geldiyse). */
  output?: string;
  /** Ölçülen süre (ms). */
  ms?: number;
};

/**
 * Gecici gorunum satiri (boot mesaji, komut ciktisi, hata).
 * `ts` olusturma anidir (gorunum siralamasi icin).
 * Uzlasim: sys/err/warn icerikleri `///`, `✗`, `!` isaretlerini TASIR;
 * MessageLine bunlara ek prefix koymaz (sadece user->❯, ai->◆ ekler).
 */
export type ExtraLine = TerminalLine & {
  ts: number;
  /** Varsa satır bir araç çağrısıdır (kart olarak render edilir). */
  tool?: ToolEvent;
  /**
   * Faz 4: hata satırında "tekrar dene" — aynı girdiyi yeniden gönderir.
   * Yalnızca bellek içi (persist edilmez); yalnız `err` satırlarında kullanılır.
   */
  retry?: () => void;
};

/**
 * OpenAI-uyumlu özel uç (proxy, Azure-benzeri, OpenRouter, LM Studio...).
 * `Provider` birliğine DOKUNULMAZ — özel uçlar ayrı listede tutulur.
 * Secret (`apiKey`) settings persist'ine ASLA yazılmaz; keystore'da
 * `custom_<id>` adıyla + bellekte `customSecrets` içinde tutulur.
 */
export interface CustomEndpoint {
  /** `custom_<slug>` — keystore anahtar adı ile aynı. */
  id: string;
  name: string;
  baseUrl: string;
  models: string[];
}

/**
 * Elle eklenen / keşfedilip eklenen model.
 * Registry'e girmez; `resolveModels` ile birleştirilir (id çakışırsa custom kazanır).
 */
export interface CustomModel {
  id: string;
  provider: Provider;
  name: string;
  capabilities: ModelCapabilities;
  contextWindow?: number;
  maxOutput?: number;
  /** models.dev kataloğundan taşınan açıklama/aile (varsa). */
  description?: string;
  family?: string;
  /** Katalog fiyatı (elle girilen `settings.prices` bunu ezebilir). */
  catalogPrice?: ModelPrice;
  /** İsteğe bağlı düşünme düzeyi eşlemesi (kanonik seviye → sağlayıcı değeri). */
  thinkingLevelMap?: ThinkingLevelMap;
}

/** API'den keşfedilen (henüz eklenmemiş) model. */
export interface DiscoveredModel {
  id: string;
  source: 'openrouter' | 'ollama' | 'openai' | 'gemini' | 'modelsDev';
  contextWindow?: number;
  /** API'nin verdiği görünen ad (varsa). */
  name?: string;
  /** API'nin verdiği azami çıktı token'ı (varsa). */
  maxOutput?: number;
  fetchedAt: number;
  /** models.dev kaynağında katalog kaydı (yalnız `source='modelsDev'`). */
  catalog?: CatalogEntry;
}

/**
 * Bir sağlayıcının `/models` ucundan canlı çekilen model kaydı.
 * Metadata eksikse `liveEntryToModel` çekirdek/models.dev kataloğundan
 * zenginleştirir; API kimlik listesi her zaman önceliklidir.
 */
export interface LiveModelEntry {
  id: string;
  name?: string;
  contextWindow?: number;
  maxOutput?: number;
}

/** Sağlayıcı başına canlı model listesi (API'den). */
export interface LiveProviderCatalog {
  /** Listenin çekildiği an (ms). */
  fetchedAt: number;
  models: LiveModelEntry[];
  /** Son yenileme hatası — eski liste korunur, yalnız bilgi amaçlıdır. */
  error?: string;
}

/** Canlı model kataloğu: yalnız başarıyla çekilmiş sağlayıcılar bulunur. */
export type LiveCatalog = Partial<Record<Provider, LiveProviderCatalog>>;

/** Kanonik düşünme düzeyleri (pi-coding-agent ile aynı sözlük). */
export const THINKING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
export type ThinkingLevel = (typeof THINKING_LEVELS)[number];

/** Kanonik seviye → sağlayıcı değeri; null seviyeyi gizler. off için değer kullanılmaz. */
export type ThinkingLevelMap = Partial<Record<Exclude<ThinkingLevel, 'off'>, string | null>>;

/** Bütçe tabanlı modellerde seviye başına token bütçesi. */
export type ThinkingBudgets = Record<Exclude<ThinkingLevel, 'off'>, number>;

/** Model başına istek parametreleri (boş = sağlayıcı varsayılanı, gönderilmez). */
export interface ModelParams {
  temperature?: number;
  maxTokens?: number;
  topP?: number;
  /** Model bazlı elle düşünme bütçesi (seviye bütçelerini ezer). */
  thinkingBudget?: number;
}

/** 1M token başına USD fiyatı (girdi/çıktı). */
export interface ModelPrice {
  input: number;
  output: number;
  /** Önbellekten okunan girdi (1M token başına USD). */
  cacheRead?: number;
  /** Önbelleğe yazılan girdi (1M token başına USD). */
  cacheWrite?: number;
}

/** models.dev fiyat kırılımı (birim: USD / 1M token). */
export interface CatalogCost {
  input?: number;
  output?: number;
  cache_read?: number;
  cache_write?: number;
  reasoning?: number;
}

/** Düşünme (reasoning) seçeneği — models.dev `reasoning_options`. */
export type ReasoningOption =
  | { type: 'toggle' }
  | { type: 'effort'; values: string[] }
  | { type: 'budget_tokens'; min?: number; max?: number };

/** Giriş/çıkış modaliteleri (text, image, audio, video, pdf). */
export interface CatalogModalities {
  input: string[];
  output: string[];
}

/**
 * models.dev katalog kaydı (tek model).
 * Alan adları normalize edilmiştir (snake_case → camelCase).
 */
export interface CatalogEntry {
  id: string;
  /** MacroCode sağlayıcısı (anthropic, openai, gemini, openrouter, deepseek, xai). */
  provider: string;
  name: string;
  description: string;
  family?: string;
  reasoning: boolean;
  reasoningOptions: ReasoningOption[];
  toolCall: boolean;
  attachment: boolean;
  structuredOutput: boolean;
  temperature: boolean;
  openWeights: boolean;
  releaseDate?: string;
  lastUpdated?: string;
  knowledge?: string;
  canonicalModelId?: string;
  modalities: CatalogModalities;
  contextLimit: number;
  outputLimit: number;
  cost?: CatalogCost;
}

/** models.dev kataloğu — sağlayıcı → model kayıtları. */
export interface ModelsDevCatalog {
  /** Kataloğun çekildiği an (ms). */
  fetchedAt: number;
  /** MacroCode sağlayıcısı → modeller (anthropic, openai, gemini, openrouter, deepseek, xai). */
  providers: Record<string, CatalogEntry[]>;
}

/**
 * Faz 5 — MCP sunucu yapılandırması (metadata; secret HARİÇ persist edilir).
 * Env değerleri bellekte `mcpSecrets` + keystore'da `custom_<id>` adıyla tutulur.
 */
export interface McpServerConfig {
  /** `mcp_<slug>` — keystore anahtar adı `custom_<id>` ile aynı kökten gelir. */
  id: string;
  name: string;
  transport: 'http' | 'stdio';
  /** HTTP/SSE uç adresi (transport http ise). */
  url?: string;
  /** stdio komutu + argümanları (transport stdio ise). */
  command?: string;
  args?: string[];
  /** Env değişken ADLARI (değerler keystore'da, burada asla değer yok). */
  envKeys?: string[];
  enabled: boolean;
  /** İzinli araç adları; null = tümü. */
  allowedTools: string[] | null;
}

/**
 * ACP (Agent Client Protocol) ajan tanımı — harici bir kodlama ajanı süreci.
 *
 * Metadata persist edilir; env DEĞERLERİ `acpSecrets` + keystore'da
 * `custom_<id>` (keystore kuralı) adıyla tutulur (bkz. `mcpServers` deseni).
 */
export interface AcpAgentConfig {
  /** `acp_<slug>` — keystore anahtarı `custom_<id>`. */
  id: string;
  name: string;
  /** stdio komutu (ör. `npx`, `uvx`, `/usr/local/bin/agent`). */
  command: string;
  args: string[];
  /** Env değişken ADLARI (değerler keystore'da; burada asla değer yok). */
  envKeys?: string[];
  enabled: boolean;
}

/** Stats: usage event recorded per request */
export interface UsageEvent {
  id: string;
  ts: number;
  sessionId: string;
  provider: string;
  model: string;
  project?: string;
  inputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  latencyMs: number;
  ttftMs: number;
  status: 'ok' | 'error' | 'rate_limited' | 'timeout' | 'cancelled';
  costUsd: number;
  estimated: number;
  toolName?: string;
  toolMs: number;
  /**
   * C4 — isteği yapan ajan: `lead` (koordinatör) veya worker profil kimliği
   * (`AgentProfile.id`). Eski kayıtlarda alan yok → `lead` sayılır.
   */
  agentId?: string;
}

/** Stats: project from workspace context */
export interface ProjectStats {
  id: string;
  name: string;
  path: string;
}
