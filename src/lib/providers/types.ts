/**
 * Sağlayıcı hedefi — headless CLI ve masaüstü uygulamasının ortak sözleşmesi.
 *
 * `ProviderTarget`, bir model çağrısının **nereye**, **hangi protokolle** ve
 * **hangi limitlerle** gideceğini tek bir yerde tanımlar. Masaüstü bunu
 * ayarlardan türetir; headless CLI ise CLI bayrağı / env / config'ten.
 */
export type ProviderTargetProvider = 'openai' | 'anthropic' | 'gemini';

export type ProviderApiFormat = 'openai-chat' | 'anthropic-messages' | 'gemini';

export interface ProviderTarget {
  provider: ProviderTargetProvider;
  apiFormat: ProviderApiFormat;
  /** Sağlayıcı/proxy taban URL'si (sonda `/` olmadan normalize edilir). */
  baseUrl: string;
  model: string;
  apiKey: string;
  /** İstek/compaction için etkin bağlam penceresi. */
  contextWindow: number;
  /** İstek gövdesine yazılacak azami çıktı token'ı. */
  maxOutputTokens: number;
  /** Sağlayıcı isteğine eklenecek ek başlıklar. */
  headers?: Record<string, string>;
  /** Yanıt başlığına kadar beklenecek azami süre (ms). */
  timeoutMs?: number;
}

/** Sağlayıcı → varsayılan API biçimi eşlemesi. */
export const DEFAULT_API_FORMAT: Record<ProviderTargetProvider, ProviderApiFormat> = {
  openai: 'openai-chat',
  anthropic: 'anthropic-messages',
  gemini: 'gemini',
};

export const PROVIDER_TARGET_PROVIDERS: readonly ProviderTargetProvider[] = [
  'openai',
  'anthropic',
  'gemini',
];

export const PROVIDER_API_FORMATS: readonly ProviderApiFormat[] = [
  'openai-chat',
  'anthropic-messages',
  'gemini',
];

/** API biçimi ile sağlayıcı ailesi uyumlu mu? */
export function isCompatibleApiFormat(
  provider: ProviderTargetProvider,
  apiFormat: ProviderApiFormat,
): boolean {
  return DEFAULT_API_FORMAT[provider] === apiFormat;
}

/** Bilinmeyen string'i geçerli sağlayıcı hedefine çevirir (yoksa null). */
export function parseProviderTargetProvider(raw: unknown): ProviderTargetProvider | null {
  if (typeof raw !== 'string') return null;
  const v = raw.trim().toLowerCase();
  return (PROVIDER_TARGET_PROVIDERS as readonly string[]).includes(v)
    ? (v as ProviderTargetProvider)
    : null;
}

export function parseProviderApiFormat(raw: unknown): ProviderApiFormat | null {
  if (typeof raw !== 'string') return null;
  const v = raw.trim().toLowerCase();
  return (PROVIDER_API_FORMATS as readonly string[]).includes(v) ? (v as ProviderApiFormat) : null;
}
