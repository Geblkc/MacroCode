import type {
  ChatMessage,
  ModelInfo,
  ProviderDef,
  ProviderId,
  StreamRequest,
  StreamResult,
} from '@/types';
import { ProviderError } from '@/types';
import { TransportError, transportStream } from './transport';
import type { AuthKind } from './transport';

/**
 * Mobil sağlayıcı kayıt defteri.
 * Model kimlikleri masaüstü MacroCode kayıt defteriyle uyumlu tutulur.
 */
export const PROVIDERS: Record<ProviderId, ProviderDef> = {
  anthropic: {
    id: 'anthropic',
    label: 'Anthropic',
    baseUrl: 'https://api.anthropic.com',
    needsKey: true,
    keyPlaceholder: 'sk-ant-…',
    keyUrl: 'https://console.anthropic.com/settings/keys',
    models: [
      { id: 'claude-opus-5-5', name: 'Claude Opus 5.5', tag: 'Güçlü' },
      { id: 'claude-sonnet-5', name: 'Claude Sonnet 5', tag: 'Dengeli' },
      { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', tag: 'Hızlı' },
    ],
  },
  openai: {
    id: 'openai',
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    needsKey: true,
    keyPlaceholder: 'sk-…',
    keyUrl: 'https://platform.openai.com/api-keys',
    models: [
      { id: 'gpt-6.1-sol', name: 'GPT-6.1 Sol' },
      { id: 'gpt-5.6', name: 'GPT-5.6' },
      { id: 'gpt-5.4-mini', name: 'GPT-5.4 Mini', tag: 'Hızlı' },
    ],
  },
  gemini: {
    id: 'gemini',
    label: 'Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    needsKey: true,
    keyPlaceholder: 'AIza…',
    keyUrl: 'https://aistudio.google.com/app/apikey',
    models: [
      { id: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash', tag: 'Hızlı' },
      { id: 'gemini-3.1-pro-preview', name: 'Gemini 3.1 Pro', tag: 'Önizleme' },
      { id: 'gemini-3.5-flash-lite', name: 'Gemini 3.5 Flash Lite' },
    ],
  },
  openrouter: {
    id: 'openrouter',
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    needsKey: true,
    keyPlaceholder: 'sk-or-…',
    keyUrl: 'https://openrouter.ai/keys',
    models: [
      { id: 'openrouter/auto', name: 'OpenRouter Auto', tag: 'Otomatik' },
      { id: 'anthropic/claude-sonnet-5.5', name: 'Claude Sonnet 5.5' },
      { id: 'openai/gpt-4o', name: 'GPT-4o' },
    ],
  },
  deepseek: {
    id: 'deepseek',
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    needsKey: true,
    keyPlaceholder: 'sk-…',
    keyUrl: 'https://platform.deepseek.com/api_keys',
    models: [
      { id: 'deepseek-chat', name: 'DeepSeek Chat' },
      { id: 'deepseek-reasoner', name: 'DeepSeek Reasoner', tag: 'Akıl yürütme' },
      { id: 'deepseek-v4-flash', name: 'DeepSeek V4 Flash', tag: 'Hızlı' },
    ],
  },
  xai: {
    id: 'xai',
    label: 'xAI Grok',
    baseUrl: 'https://api.x.ai/v1',
    needsKey: true,
    keyPlaceholder: 'xai-…',
    keyUrl: 'https://console.x.ai',
    models: [
      { id: 'grok-4.20', name: 'Grok 4.20' },
      { id: 'grok-4.7', name: 'Grok 4.7' },
      { id: 'grok-latest', name: 'Grok Latest' },
    ],
  },
  ollama: {
    id: 'ollama',
    label: 'Ollama',
    baseUrl: 'http://localhost:11434',
    needsKey: false,
    keyPlaceholder: 'http://localhost:11434',
    models: [
      { id: 'llama3.3', name: 'Llama 3.3' },
      { id: 'qwen3', name: 'Qwen 3' },
      { id: 'llama3.1', name: 'Llama 3.1' },
    ],
  },
};

export const PROVIDER_IDS = Object.keys(PROVIDERS) as ProviderId[];

export function providerLabel(id: ProviderId): string {
  return PROVIDERS[id]?.label ?? id;
}

export function defaultModelFor(id: ProviderId): string {
  return PROVIDERS[id].models[0].id;
}

export function allModels(): Array<ModelInfo & { provider: ProviderId; providerLabel: string }> {
  return PROVIDER_IDS.flatMap((id) =>
    PROVIDERS[id].models.map((m) => ({
      ...m,
      provider: id,
      providerLabel: PROVIDERS[id].label,
    })),
  );
}

export function findModel(id: string): { provider: ProviderId; model: ModelInfo } | null {
  for (const provider of PROVIDER_IDS) {
    const model = PROVIDERS[provider].models.find((m) => m.id === id);
    if (model) return { provider, model };
  }
  return null;
}

export function normalizeBaseUrl(provider: ProviderId, raw: string): string {
  const trimmed = raw.trim();
  return (trimmed || PROVIDERS[provider].baseUrl).replace(/\/+$/, '');
}

/** İsteğe bağlı: özel URL'de model listesini elle eklemek için model kimliği doğrulama. */
export function isValidModelId(id: string): boolean {
  return /^[A-Za-z0-9._:/-]{1,120}$/.test(id);
}

// ---------------------------------------------------------------------------
// SSE / NDJSON yardımcıları (saf, test edilebilir)
// ---------------------------------------------------------------------------

/** Art arda gelen metin parçalarını `\n\n` sınırlarına göre ayırır. */
export function createSSEParser(
  onEvent: (event: string, data: string) => void,
): (chunk: string) => void {
  let buffer = '';
  return (chunk: string) => {
    buffer += chunk.replace(/\r\n/g, '\n');
    let idx = buffer.indexOf('\n\n');
    while (idx !== -1) {
      const raw = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      let event = '';
      const dataLines: string[] = [];
      for (const line of raw.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
      }
      if (dataLines.length) onEvent(event, dataLines.join('\n'));
      idx = buffer.indexOf('\n\n');
    }
  };
}

export function createLineParser(onLine: (line: string) => void): (chunk: string) => void {
  let buffer = '';
  return (chunk: string) => {
    buffer += chunk;
    let idx = buffer.indexOf('\n');
    while (idx !== -1) {
      const line = buffer.slice(0, idx).replace(/\r$/, '');
      buffer = buffer.slice(idx + 1);
      if (line.trim()) onLine(line);
      idx = buffer.indexOf('\n');
    }
  };
}

export function extractErrorMessage(body: string): string {
  try {
    const parsed = JSON.parse(body) as {
      error?: { message?: string } | string;
      message?: string;
    };
    if (typeof parsed.error === 'string') return parsed.error;
    if (parsed.error?.message) return parsed.error.message;
    if (parsed.message) return parsed.message;
  } catch {
    // gövde JSON değil — ham metni kırpıp döndür
  }
  return body.trim().slice(0, 300);
}

// ---------------------------------------------------------------------------
// Sağlayıcı isteği kurulumu (saf, test edilebilir)
// ---------------------------------------------------------------------------

export interface ProviderRequestSpec {
  url: string;
  auth: AuthKind;
  headers: Array<[string, string]>;
  body: string;
}

/** Sağlayıcıya özel HTTP isteğini kurar. API anahtarı burada yer almaz; Rust enjekte eder. */
export function buildProviderRequest(
  provider: ProviderId,
  req: StreamRequest,
): ProviderRequestSpec {
  const base = normalizeBaseUrl(provider, req.baseUrl);
  const jsonHeaders: Array<[string, string]> = [
    ['content-type', 'application/json'],
    ['accept', 'text/event-stream, application/x-ndjson, application/json'],
  ];
  if (provider === 'anthropic') {
    const body: Record<string, unknown> = {
      model: req.model,
      max_tokens: 8192,
      stream: true,
      messages: req.messages.map((m) => ({ role: m.role, content: m.content })),
    };
    if (req.systemPrompt.trim()) body.system = req.systemPrompt.trim();
    return {
      url: `${base}/v1/messages`,
      auth: 'anthropic',
      headers: jsonHeaders,
      body: JSON.stringify(body),
    };
  }
  if (provider === 'gemini') {
    const contents = req.messages.map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    }));
    const body: Record<string, unknown> = { contents };
    if (req.systemPrompt.trim()) {
      body.systemInstruction = { parts: [{ text: req.systemPrompt.trim() }] };
    }
    return {
      url: `${base}/models/${encodeURIComponent(req.model)}:streamGenerateContent?alt=sse`,
      auth: 'gemini-query',
      headers: jsonHeaders,
      body: JSON.stringify(body),
    };
  }
  if (provider === 'ollama') {
    const messages: ChatMessage[] = [];
    if (req.systemPrompt.trim())
      messages.push({ role: 'system', content: req.systemPrompt.trim() });
    messages.push(...req.messages);
    return {
      url: `${base}/api/chat`,
      auth: 'none',
      headers: jsonHeaders,
      body: JSON.stringify({ model: req.model, messages, stream: true }),
    };
  }
  const messages: Array<{ role: string; content: string }> = [];
  if (req.systemPrompt.trim()) messages.push({ role: 'system', content: req.systemPrompt.trim() });
  messages.push(...req.messages);
  return {
    url: `${base}/chat/completions`,
    auth: 'bearer',
    headers: jsonHeaders,
    body: JSON.stringify({ model: req.model, messages, stream: true }),
  };
}

interface StreamHooks {
  onDelta: (text: string) => void;
  onReasoning?: (text: string) => void;
  onUsage?: (usage: { input?: number; output?: number }) => void;
}

// ---------------------------------------------------------------------------
// Sağlayıcıya özel akışlar
// ---------------------------------------------------------------------------

function toProviderError(err: unknown): ProviderError {
  if (err instanceof ProviderError) return err;
  if (err instanceof TransportError) {
    if (err.kind === 'aborted') {
      const abort = new Error('aborted');
      abort.name = 'AbortError';
      return abort as unknown as ProviderError;
    }
    const kind: ProviderError['kind'] =
      err.kind === 'http'
        ? 'http'
        : err.kind === 'timeout'
          ? 'timeout'
          : err.kind === 'stream'
            ? 'stream'
            : err.kind === 'noKey'
              ? 'noKey'
              : 'network';
    return new ProviderError(err.message, err.status, kind);
  }
  return new ProviderError(err instanceof Error ? err.message : String(err), undefined, 'unknown');
}

/** İstek gövdesini taşır ve SSE/NDJSON metin parçalarını `onText`e verir. */
async function runProviderRequest(
  provider: ProviderId,
  req: StreamRequest,
  onText: (text: string) => void,
): Promise<void> {
  const spec = buildProviderRequest(provider, req);
  try {
    await transportStream({ ...spec, provider }, onText, req.signal);
  } catch (err) {
    throw toProviderError(err);
  }
}

async function streamOpenAICompatible(req: StreamRequest, hooks: StreamHooks): Promise<void> {
  const parser = createSSEParser((_event, data) => {
    if (data === '[DONE]') return;
    try {
      const json = JSON.parse(data) as {
        choices?: Array<{
          delta?: { content?: string | null; reasoning_content?: string | null };
        }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      const delta = json.choices?.[0]?.delta;
      if (delta?.content) hooks.onDelta(delta.content);
      if (delta?.reasoning_content) hooks.onReasoning?.(delta.reasoning_content);
      if (json.usage) {
        hooks.onUsage?.({
          input: json.usage.prompt_tokens,
          output: json.usage.completion_tokens,
        });
      }
    } catch {
      // bozuk SSE satırı — atla
    }
  });
  await runProviderRequest(req.provider, req, (text) => parser(text));
}

async function streamAnthropic(req: StreamRequest, hooks: StreamHooks): Promise<void> {
  const parser = createSSEParser((event, data) => {
    try {
      const json = JSON.parse(data) as {
        type?: string;
        delta?: { type?: string; text?: string; thinking?: string };
        message?: { usage?: { input_tokens?: number; output_tokens?: number } };
        usage?: { input_tokens?: number; output_tokens?: number };
      };
      if (event === 'content_block_delta' || json.type === 'content_block_delta') {
        if (json.delta?.type === 'thinking_delta' && json.delta.thinking) {
          hooks.onReasoning?.(json.delta.thinking);
        } else if (json.delta?.text) {
          hooks.onDelta(json.delta.text);
        }
      } else if (json.type === 'message_start' && json.message?.usage) {
        hooks.onUsage?.({ input: json.message.usage.input_tokens });
      } else if (json.type === 'message_delta' && json.usage) {
        hooks.onUsage?.({ output: json.usage.output_tokens });
      }
    } catch {
      // atla
    }
  });
  await runProviderRequest('anthropic', req, (text) => parser(text));
}

async function streamGemini(req: StreamRequest, hooks: StreamHooks): Promise<void> {
  const parser = createSSEParser((_event, data) => {
    try {
      const json = JSON.parse(data) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>;
        usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
      };
      const parts = json.candidates?.[0]?.content?.parts ?? [];
      for (const part of parts) {
        if (!part.text) continue;
        if (part.thought) hooks.onReasoning?.(part.text);
        else hooks.onDelta(part.text);
      }
      if (json.usageMetadata) {
        hooks.onUsage?.({
          input: json.usageMetadata.promptTokenCount,
          output: json.usageMetadata.candidatesTokenCount,
        });
      }
    } catch {
      // atla
    }
  });
  await runProviderRequest('gemini', req, (text) => parser(text));
}

async function streamOllama(req: StreamRequest, hooks: StreamHooks): Promise<void> {
  const onLine = (line: string) => {
    try {
      const json = JSON.parse(line) as {
        message?: { content?: string; thinking?: string };
        done?: boolean;
        prompt_eval_count?: number;
        eval_count?: number;
      };
      if (json.message?.content) hooks.onDelta(json.message.content);
      if (json.message?.thinking) hooks.onReasoning?.(json.message.thinking);
      if (json.done) {
        hooks.onUsage?.({ input: json.prompt_eval_count, output: json.eval_count });
      }
    } catch {
      // atla
    }
  };
  const parser = createLineParser(onLine);
  await runProviderRequest('ollama', req, (text) => parser(text));
  // Son satır yeni satırla bitmemiş olabilir — kalan tamponu boşalt
  parser('\n');
}

const RETRY_DELAY_MS = 600;

/** Hata yeniden denenmeli mi? Yalnızca içerik gelmeden oluşan geçici hatalar. */
export function isRetryable(err: ProviderError): boolean {
  if (err.kind === 'network' || err.kind === 'timeout' || err.kind === 'stream') return true;
  if (err.kind === 'http' && err.status != null) {
    return (
      err.status === 408 ||
      err.status === 500 ||
      err.status === 502 ||
      err.status === 503 ||
      err.status === 504
    );
  }
  return false;
}

function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError';
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Tüm sağlayıcılar için tek giriş noktası. Biriken yanıtı ve akıl yürütmeyi döndürür.
 * İçerik gelmeden oluşan geçici hatada bir kez otomatik yeniden dener.
 * Hata durumunda `ProviderError` veya `AbortError` fırlatır.
 */
export async function streamChat(req: StreamRequest): Promise<StreamResult> {
  let content = '';
  let reasoning = '';
  let usage: StreamResult['usage'];
  let emitted = false;
  const hooks: StreamHooks = {
    onDelta: (text) => {
      emitted = true;
      content += text;
      req.onDelta(text);
    },
    onReasoning: (text) => {
      emitted = true;
      reasoning += text;
      req.onReasoning?.(text);
    },
    onUsage: (u) => {
      usage = { ...usage, ...u };
    },
  };

  const attempt = async () => {
    if (req.provider === 'anthropic') await streamAnthropic(req, hooks);
    else if (req.provider === 'gemini') await streamGemini(req, hooks);
    else if (req.provider === 'ollama') await streamOllama(req, hooks);
    else await streamOpenAICompatible(req, hooks);
  };

  for (let tryIndex = 0; ; tryIndex++) {
    try {
      await attempt();
      break;
    } catch (err) {
      const providerErr = toProviderError(err);
      if (tryIndex === 0 && !emitted && isRetryable(providerErr) && !req.signal?.aborted) {
        try {
          await delay(RETRY_DELAY_MS, req.signal);
        } catch {
          throw Object.assign(new Error('aborted'), { name: 'AbortError' });
        }
        continue;
      }
      throw providerErr;
    }
  }

  return { content, reasoning, usage };
}

export { isAbortError };
