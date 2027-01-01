import { isTauri } from '@/platform/tauri';
import { getDevSecret } from '@/platform/secureStore';
import type { ProviderId } from '@/types';

/**
 * Sağlayıcı istekleri için tek taşıma katmanı.
 *
 * - **Tauri:** Rust `http_stream` komutu — anahtar Rust'ta enjekte edilir,
 *   gövde `Channel` ile parça parça gelir, iptal `http_cancel` ile yapılır.
 * - **Tarayıcı önizlemesi:** doğrudan `fetch` + `ReadableStream` (yalnızca geliştirme).
 */

export type AuthKind = 'bearer' | 'anthropic' | 'gemini-query' | 'none';

export interface HttpStreamRequest {
  requestId: string;
  provider: ProviderId;
  url: string;
  auth: AuthKind;
  headers: Array<[string, string]>;
  body: string;
}

export interface TransportErrorInit {
  status?: number;
  kind: 'http' | 'network' | 'timeout' | 'stream' | 'noKey' | 'insecure' | 'aborted';
  message: string;
}

export class TransportError extends Error {
  status?: number;
  kind: TransportErrorInit['kind'];
  constructor(init: TransportErrorInit) {
    super(init.message);
    this.name = 'TransportError';
    this.kind = init.kind;
    this.status = init.status;
  }
}

interface RustStreamEvent {
  kind: 'chunk' | 'done' | 'error';
  data?: string;
  status?: number | null;
  code?: string;
  message?: string;
}

function newRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

function abortError(): TransportError {
  return new TransportError({ kind: 'aborted', message: 'aborted' });
}

/** Rust hata kodunu taşıma hatasına çevirir. */
export function mapRustError(ev: {
  code?: string;
  status?: number | null;
  message?: string;
}): TransportError {
  const status = typeof ev.status === 'number' ? ev.status : undefined;
  switch (ev.code) {
    case 'http':
      return new TransportError({
        kind: 'http',
        status,
        message: `HTTP ${status ?? 0}: ${(ev.message ?? '').trim()}`,
      });
    case 'network':
      return new TransportError({ kind: 'network', message: 'network' });
    case 'timeout':
      return new TransportError({ kind: 'timeout', message: 'timeout' });
    case 'stream':
      return new TransportError({ kind: 'stream', message: 'stream-lost' });
    case 'no-key':
      return new TransportError({ kind: 'noKey', message: 'no-key' });
    case 'insecure-url':
    case 'invalid-url':
      return new TransportError({ kind: 'insecure', message: ev.code });
    default:
      return new TransportError({ kind: 'network', message: ev.message || ev.code || 'network' });
  }
}

async function streamViaRust(
  req: HttpStreamRequest,
  onChunk: (text: string) => void,
  signal?: AbortSignal,
): Promise<void> {
  const { invoke } = await import('@tauri-apps/api/core');
  const { Channel } = await import('@tauri-apps/api/core');

  return new Promise<void>((resolve, reject) => {
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', onAbort);
      fn();
    };
    const onAbort = () => {
      void invoke('http_cancel', { requestId: req.requestId }).catch(() => {});
      finish(() => reject(abortError()));
    };
    if (signal?.aborted) {
      reject(abortError());
      return;
    }
    signal?.addEventListener('abort', onAbort);

    const channel = new Channel<RustStreamEvent>();
    channel.onmessage = (ev) => {
      if (ev.kind === 'chunk') {
        if (ev.data) onChunk(ev.data);
      } else if (ev.kind === 'done') {
        finish(resolve);
      } else if (ev.kind === 'error') {
        finish(() => reject(mapRustError(ev)));
      }
    };

    invoke('http_stream', { request: req, onEvent: channel }).catch((err) => {
      finish(() => reject(new TransportError({ kind: 'network', message: String(err) })));
    });
  });
}

async function streamViaFetch(
  req: HttpStreamRequest,
  onChunk: (text: string) => void,
  signal?: AbortSignal,
): Promise<void> {
  const headers: Record<string, string> = {};
  for (const [k, v] of req.headers) headers[k] = v;
  let url = req.url;
  if (req.auth !== 'none') {
    const key = getDevSecret(req.provider);
    if (!key) throw new TransportError({ kind: 'noKey', message: 'no-key' });
    if (req.auth === 'bearer') headers.Authorization = `Bearer ${key}`;
    else if (req.auth === 'anthropic') {
      headers['x-api-key'] = key;
      headers['anthropic-version'] = '2023-06-01';
      headers['anthropic-dangerous-direct-browser-access'] = 'true';
    } else if (req.auth === 'gemini-query') {
      const u = new URL(url);
      u.searchParams.set('key', key);
      url = u.toString();
    }
  }
  let res: Response;
  try {
    res = await fetch(url, { method: 'POST', signal, headers, body: req.body });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw abortError();
    throw new TransportError({ kind: 'network', message: 'network' });
  }
  if (!res.ok) {
    let body = '';
    try {
      body = await res.text();
    } catch {
      // yut
    }
    throw new TransportError({
      kind: 'http',
      status: res.status,
      message: `HTTP ${res.status}: ${body.trim().slice(0, 2000)}`,
    });
  }
  if (!res.body) throw new TransportError({ kind: 'stream', message: 'stream-lost' });
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) onChunk(decoder.decode(value, { stream: true }));
    }
    const tail = decoder.decode();
    if (tail) onChunk(tail);
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw abortError();
    throw new TransportError({ kind: 'stream', message: 'stream-lost' });
  } finally {
    reader.releaseLock();
  }
}

/** İsteği taşır; gövde parçalarını `onChunk` ile verir. Hata/iptal durumunda reddeder. */
export function transportStream(
  req: Omit<HttpStreamRequest, 'requestId'>,
  onChunk: (text: string) => void,
  signal?: AbortSignal,
): Promise<void> {
  const full: HttpStreamRequest = { ...req, requestId: newRequestId() };
  return isTauri() ? streamViaRust(full, onChunk, signal) : streamViaFetch(full, onChunk, signal);
}
