/**
 * Sağlayıcı uç noktası çözümleme — API biçimi başına base URL + yol kuralı.
 *
 * Tek kaynak: openai-uyumlu, Anthropic, Gemini ve headless CLI aynı fonksiyonu
 * kullanır; böylece proxy adresi verildiğinde sabit sağlayıcı hostuna kaçış
 * olmaz ve testler birebir URL doğrulayabilir.
 */

/** Sondaki `/` karakterlerini temizler. */
export function trimBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, '');
}

/** OpenAI `chat/completions` URL'si (`{base}/chat/completions`). */
export function openaiChatUrl(baseUrl: string): string {
  const base = trimBaseUrl(baseUrl);
  if (/\/chat\/completions$/.test(base)) return base;
  return `${base}/chat/completions`;
}

/** OpenAI-uyumlu model listesi URL'si (`{base}/models`). */
export function openaiModelsUrl(baseUrl: string): string {
  const base = trimBaseUrl(baseUrl);
  if (/\/models$/.test(base)) return base;
  return `${base}/models`;
}

/**
 * Anthropic Messages URL'si.
 *
 * - `https://api.anthropic.com` → `https://api.anthropic.com/v1/messages`
 * - `https://proxy/v1` → `https://proxy/v1/messages`
 * - `https://proxy/v1/messages` → aynen korunur
 */
export function anthropicMessagesUrl(baseUrl: string): string {
  const base = trimBaseUrl(baseUrl);
  if (/\/v1\/messages$/.test(base)) return base;
  if (/\/v1$/.test(base)) return `${base}/messages`;
  return `${base}/v1/messages`;
}

/** Gemini API kökü: sondaki `/v1` ya da `/v1beta` korunur, yoksa `/v1beta` eklenir. */
export function geminiApiBase(baseUrl: string): string {
  const base = trimBaseUrl(baseUrl);
  if (/\/v1beta$/.test(base) || /\/v1$/.test(base)) return base;
  return `${base}/v1beta`;
}

/** Gemini SSE akış URL'si. */
export function geminiStreamUrl(baseUrl: string, model: string, apiKey: string): string {
  return `${geminiApiBase(baseUrl)}/models/${encodeURIComponent(model)}:streamGenerateContent?key=${encodeURIComponent(apiKey)}&alt=sse`;
}

/** Gemini model listesi URL'si. */
export function geminiModelsUrl(baseUrl: string, apiKey: string): string {
  return `${geminiApiBase(baseUrl)}/models?key=${encodeURIComponent(apiKey)}`;
}
