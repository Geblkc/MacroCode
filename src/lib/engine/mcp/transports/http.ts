/**
 * Faz 5 — HTTP/SSE MCP transport (WebView fetch).
 * Yanıt tek JSON ya da SSE akışı olabilir; eşleşen id'li mesaj alınır.
 *
 * Aşama 2: SSEprogress bildirimleri boşta kalma sayacını sıfırlar; ayrı bir
 * toplam sınır sonsuz akışı durdurur.
 */
import { McpError, parseResponse, isResponseLike, isProgressNotification } from '../protocol';
import type { McpTransport } from '../client';
import { fetchFor } from '../../../providers/rustFetch';
import { MCP_DEFAULT_IDLE_TIMEOUT_MS, mcpTotalTimeoutMs } from '../timeouts';
export interface HttpTransportOptions {
  url: string;
  headers?: Record<string, string>;
  /** Boşta kalma zaman aşımı (ms), progress ile sıfırlanır. */
  timeoutMs?: number;
  /** Mutlak toplam sınır (ms). */
  maxTotalMs?: number;
  fetchImpl?: typeof fetch;
}

/** O7 — HTTP gövde tavanı: hızlı uygulama sonsuz SSE akışı açamaz. */
const MAX_BODY_BYTES = 8 * 1024 * 1024;

/** Gövdeyi tek JSON-RPC yanıt metnine indirger (SSE `data:` satırları dahil). */
export function extractResponseText(body: string, id: number | string): string {
  const trimmed = body.trim();
  if (trimmed.startsWith('{')) return trimmed;
  // SSE: eşleşen id'li son data satırı.
  let fallback: string | null = null;
  for (const line of body.split('\n')) {
    const t = line.trim();
    if (!t.startsWith('data:')) continue;
    const payload = t.slice(5).trim();
    if (!payload || payload === '[DONE]') continue;
    try {
      const v = JSON.parse(payload) as { id?: unknown; method?: unknown };
      if (isResponseLike(v) && v.id === id) return payload;
      fallback ??= payload;
    } catch {
      // bozuk satır atlanır
    }
  }
  if (fallback) return fallback;
  throw new McpError('mcp: yanıtta eşleşen mesaj yok');
}

/**
 * MCP HTTP transport'ın fetch seçimi.
 * - `injected` (test) her zaman kazanır.
 * - Tauri'de ve hedef CSP `connect-src` dışındaysa Rust `proxy_fetch` kullanılır.
 */
export function mcpFetchFor(url: string, injected?: typeof fetch): typeof fetch {
  return fetchFor(url, injected);
}

interface StreamTimers {
  armIdle(): void;
  reason(): 'idle' | 'total' | null;
  clear(): void;
}

/** Fetch ve gövde okuması için boşta kalma + toplam zamanlayıcıları. */
function createTimers(ctrl: AbortController, idleMs: number, totalMs: number): StreamTimers {
  let expired: 'idle' | 'total' | null = null;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  const armIdle = () => {
    if (idleTimer !== null) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      expired = 'idle';
      ctrl.abort();
    }, idleMs);
  };
  const totalTimer = setTimeout(() => {
    expired = 'total';
    ctrl.abort();
  }, totalMs);
  armIdle();
  return {
    armIdle,
    reason: () => expired,
    clear: () => {
      clearTimeout(totalTimer);
      if (idleTimer !== null) clearTimeout(idleTimer);
    },
  };
}

/**
 * Gövdeyi artımlı okur: SSE progress bildirimi gelince boşta kalma sayacını
 * sıfırlar, eşleşen yanıt gelince erken döner. Bayt tavanı korunur.
 */
async function readResponseStream(
  res: Response,
  timers: StreamTimers,
  expectId: number | string | null,
): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) {
    // Gövde stream'i yoksa (polyfill/test fake'i) text() üzerinden denetlenir.
    const t = await res.text();
    if (t.length > MAX_BODY_BYTES) throw new McpError('mcp: yanıt gövdesi çok büyük');
    return extractResponseText(t, expectId ?? 0);
  }
  const decoder = new TextDecoder();
  let full = '';
  let lineBuf = '';
  let totalBytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    totalBytes += value.byteLength;
    if (totalBytes > MAX_BODY_BYTES) {
      try {
        await reader.cancel();
      } catch {
        // iptal hatası yoksayılır
      }
      throw new McpError('mcp: yanıt gövdesi çok büyük');
    }
    const text = decoder.decode(value, { stream: true });
    full += text;
    lineBuf += text;
    let idx: number;
    while ((idx = lineBuf.indexOf('\n')) >= 0) {
      const line = lineBuf.slice(0, idx).trim();
      lineBuf = lineBuf.slice(idx + 1);
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;
      try {
        const v = JSON.parse(payload) as { id?: unknown; method?: unknown };
        if (isProgressNotification(v)) {
          timers.armIdle();
          continue;
        }
        if (isResponseLike(v) && v.id === expectId) {
          try {
            await reader.cancel();
          } catch {
            // iptal hatası yoksayılır
          }
          return payload;
        }
      } catch {
        // bozuk satır atlanır
      }
    }
  }
  return extractResponseText(full, expectId ?? 0);
}

export function createHttpTransport(opts: HttpTransportOptions): McpTransport {
  // Faz 7 A5: `fetchFor` — CSP `connect-src` dışındaki uzak MCP origin'leri
  // Rust `proxy_fetch` köprüsüne düşer (diğer tüm ağ yollarıyla aynı davranış).
  const fetchImpl = mcpFetchFor(opts.url, opts.fetchImpl);
  const idleTimeoutMs = opts.timeoutMs ?? MCP_DEFAULT_IDLE_TIMEOUT_MS;
  const totalTimeoutMs = opts.maxTotalMs ?? mcpTotalTimeoutMs(idleTimeoutMs);
  let lastId: number | string | null = null;
  let closed = false;
  // Gönderilen yanıtlar (HTTP istek/yanıt eşleşmesi `send` içinde tamamlanır).
  const pending: string[] = [];

  return {
    async send(messageText: string): Promise<void> {
      if (closed) throw new McpError('mcp: transport kapalı');
      try {
        const v = JSON.parse(messageText) as { id?: unknown };
        if (v && typeof v === 'object' && 'id' in v) {
          lastId = (v as { id: number | string }).id;
        }
      } catch {
        // id çıkarılamazsa ham gönderilir
      }
      const ctrl = new AbortController();
      const timers = createTimers(ctrl, idleTimeoutMs, totalTimeoutMs);
      try {
        const res = await fetchImpl(opts.url, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
            ...(opts.headers ?? {}),
          },
          body: messageText,
          signal: ctrl.signal,
        });
        if (!res.ok) {
          throw new McpError(`mcp: http ${res.status}`);
        }
        // Yanıtı sakla; read() teslim eder (SSE gövdesi dahil).
        pending.push(await readResponseStream(res, timers, lastId));
      } catch (e) {
        if (e instanceof McpError) throw e;
        if (e instanceof DOMException && e.name === 'AbortError') {
          throw new McpError(
            timers.reason() === 'total' ? 'mcp: http toplam zaman aşımı' : 'mcp: http zaman aşımı',
          );
        }
        throw new McpError(`mcp: ağ hatası: ${e instanceof Error ? e.message : String(e)}`);
      } finally {
        timers.clear();
      }
    },
    async read(): Promise<string> {
      const next = pending.shift();
      if (next === undefined) throw new McpError('mcp: okunacak yanıt yok');
      // Zarfsal doğrulama erken yapılır (id eşleşmesi client katmanında).
      parseResponse(next);
      return next;
    },
    async close(): Promise<void> {
      closed = true;
      pending.length = 0;
    },
  };
}
