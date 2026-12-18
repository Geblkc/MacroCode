/**
 * ACP istemcisi — tam çift yönlü JSON-RPC 2.0 çerçevesi.
 *
 * MCP istemcisinden (`lib/engine/mcp/client.ts`) farkı: MCP'de sunucu yalnızca
 * isteğe yanıt verir; ACP'de **ajan da istemciye istek gönderir**:
 *   - `session/update` bildirimleri (metin, düşünme, araç çağrıları, plan…)
 *   - `session/request_permission` (araç çalıştırma izni)
 *   - `fs/read_text_file`, `fs/write_text_file`
 *   - `terminal/create`, `terminal/output`, `terminal/wait_for_exit`, …
 *
 * Bu yüzden istemci arka planda sürekli bir **okuma döngüsü** çalıştırır ve
 * gelen her zarfta yönlendirme yapar. `request()` yanıtı, `notify()` yanıtsız
 * gönderir; ajanın isteklerini `setRequestHandler` ile karşılarız.
 */
import {
  ACP_ERROR,
  AcpError,
  createErrorResponse,
  createNotification,
  createRequest,
  createResponse,
  parseIncoming,
  type IncomingMessage,
} from './protocol';

export interface AcpTransport {
  /** Tek JSON-RPC mesajı gönderir (satır sonu transporta aittir). */
  send(messageText: string): Promise<void>;
  /** Tek JSON-RPC satırı okur (ham — bildirim/istek satırları dahil). */
  read(): Promise<string>;
  close(): Promise<void>;
}

/** Ajan-yönlü istek işleyicisi: parametre alır, `result` döner (hata → throw). */
export type AcpRequestHandler = (params: unknown) => Promise<unknown>;

export interface AcpClientOptions {
  /** İstek zaman aşımı (ms). `0` = sınırsız (uzun prompt turları). */
  timeoutMs?: number;
}

interface PendingCall {
  method: string;
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer?: ReturnType<typeof setTimeout> | null;
}

function errorOf(e: unknown): AcpError {
  if (e instanceof AcpError) return e;
  return new AcpError(e instanceof Error ? e.message : String(e), ACP_ERROR.internal);
}

/**
 * Okuma zaman aşımı hatasını tanır (ölümcül DEĞİL — boşta bekleme).
 *
 * Rust `mcp_read` zaman aşımında `mcp: yanıt zaman aşımı` döner; transport
 * bunu sarmalar. Yapısal kod (varsa `code === -32800` ya da `AbortError`)
 * metne tercih edilir, ama yalnız metin üzerinden ayırt etmek zorundayız —
 * bu yüzden iki biçimi de kabul ederiz.
 */
function isReadTimeout(e: unknown): boolean {
  if (!e) return false;
  const code = (e as { code?: unknown }).code;
  if (code === 'ETIMEDOUT' || code === 'ABORT_ERR' || code === ACP_ERROR.requestCancelled) {
    return true;
  }
  const name = (e as { name?: unknown }).name;
  if (name === 'AbortError') return true;
  const msg = e instanceof Error ? e.message : String(e);
  return /zaman aşımı|timeout|timed out/i.test(msg);
}

export class AcpClient {
  private nextId = 1;
  private closed = false;
  private started = false;
  private pending = new Map<number | string, PendingCall>();
  private requestHandlers = new Map<string, AcpRequestHandler>();
  private notificationHandlers = new Map<string, (params: unknown) => void>();
  /** Okuma döngüsünde oluşan ölümcül hata (transport kapandı vb.). */
  private readLoopError: Error | null = null;
  private loopPromise: Promise<void> | null = null;
  /** Kapanışta bekleyen çağrıları reddetmek için. */
  private closeListeners: Array<(reason: Error) => void> = [];

  constructor(
    private readonly transport: AcpTransport,
    private readonly opts: AcpClientOptions = {},
  ) {}

  /** Ajan-yönlü bir isteğe işleyici bağlar (`session/request_permission` …). */
  setRequestHandler(method: string, handler: AcpRequestHandler): void {
    this.requestHandlers.set(method, handler);
  }

  /** Bildirim dinleyicisi bağlar (`session/update`, `session/cancel` …). */
  onNotification(method: string, handler: (params: unknown) => void): void {
    this.notificationHandlers.set(method, handler);
  }

  /** Okuma döngüsünü başlatır (idempotent). */
  start(): void {
    if (this.started) return;
    this.started = true;
    this.loopPromise = this.readLoop();
  }

  /** Okuma döngüsünün bitmesini bekler (test/close için). */
  async waitIdle(): Promise<void> {
    await this.loopPromise;
  }

  private async readLoop(): Promise<void> {
    while (!this.closed) {
      let line: string;
      try {
        line = await this.transport.read();
      } catch (e) {
        // Okuma zaman aşımı ölümcül değildir (boşta bekleme); döngü sürer.
        // Metin eşleşmesi Rust `mcp: yanıt zaman aşımı` iletisine bağlıdır;
        // `AcpError`/`isReadTimeout` kancası da (varsa) tanınır.
        if (isReadTimeout(e)) continue;
        const msg = e instanceof Error ? e.message : String(e);
        this.failAll(new AcpError(`acp: okuma döngüsü kapandı: ${msg}`));
        return;
      }
      const trimmed = line.trim();
      if (!trimmed) continue;
      const msg = parseIncoming(trimmed);
      if (!msg) continue; // bozuk/ilgisiz satır — sessizce atla
      try {
        if (msg.kind === 'response') this.handleResponse(msg);
        // Ajan-yönlü istekler döngüyü BLOKLAMAZ: `terminal/wait_for_exit` gibi
        // uzun bir istek beklenirken `session/update` bildirimleri akmaya ve
        // yanıtlar işlenmeye devam eder (aksi halde transkript donardı).
        else if (msg.kind === 'request') void this.handleRequest(msg).catch(() => {});
        else this.handleNotification(msg);
      } catch {
        // Tek mesajın işlenmesi döngüyü düşürmez.
      }
    }
  }

  private handleResponse(msg: Extract<IncomingMessage, { kind: 'response' }>): void {
    const call = this.pending.get(msg.id);
    if (!call) return;
    this.pending.delete(msg.id);
    if (call.timer) clearTimeout(call.timer);
    if (msg.error) {
      call.reject(
        new AcpError(msg.error.message || 'acp: istek hatası', msg.error.code, msg.error.data),
      );
    } else {
      call.resolve(msg.result);
    }
  }

  private async handleRequest(msg: Extract<IncomingMessage, { kind: 'request' }>): Promise<void> {
    const handler = this.requestHandlers.get(msg.method);
    if (!handler) {
      await this.safeSend(
        createErrorResponse(
          msg.id,
          ACP_ERROR.methodNotFound,
          `acp: bilinmeyen istek: ${msg.method}`,
        ),
      );
      return;
    }
    try {
      const result = await handler(msg.params);
      await this.safeSend(createResponse(msg.id, result ?? null));
    } catch (e) {
      const err = errorOf(e);
      await this.safeSend(
        createErrorResponse(msg.id, err.code ?? ACP_ERROR.internal, err.message, err.data),
      );
    }
  }

  private handleNotification(msg: Extract<IncomingMessage, { kind: 'notification' }>): void {
    const handler = this.notificationHandlers.get(msg.method);
    if (!handler) return;
    try {
      handler(msg.params);
    } catch {
      // Dinleyici hatası döngüyü düşürmez.
    }
  }

  private async safeSend(payload: unknown): Promise<void> {
    if (this.closed) return;
    try {
      await this.transport.send(JSON.stringify(payload));
    } catch {
      // Yazma hatası — kapanışta bekleyen çağrıları zaten reddediyoruz.
    }
  }

  /**
   * İstek gönderir ve yanıtı bekler.
   *
   * `opts.timeoutMs` bu çağrı için varsayılan zaman aşımını ezer (`0` = sınırsız).
   * `session/prompt` bir ajan turunun tamamı olabilir — build/test koşan ajan
   * dakikalarca sürebilir, bu yüzden çağıran onu sınırsız bırakmalıdır.
   */
  async request<T = unknown>(
    method: string,
    params?: unknown,
    opts?: { timeoutMs?: number },
  ): Promise<T> {
    if (this.closed) throw new AcpError('acp: istemci kapalı');
    if (this.readLoopError) throw this.readLoopError;
    this.start();
    const id = this.nextId++;
    const result = await new Promise<unknown>((resolve, reject) => {
      const call: PendingCall = { method, resolve, reject, timer: null };
      const timeoutMs = opts?.timeoutMs ?? this.opts.timeoutMs ?? 0;
      if (timeoutMs > 0) {
        call.timer = setTimeout(() => {
          if (!this.pending.has(id)) return;
          this.pending.delete(id);
          reject(new AcpError(`acp: ${method} zaman aşımı`, ACP_ERROR.requestCancelled));
        }, timeoutMs);
      }
      this.pending.set(id, call);
      this.transport.send(JSON.stringify(createRequest(id, method, params))).catch((e: unknown) => {
        const call2 = this.pending.get(id);
        if (!call2) return;
        this.pending.delete(id);
        if (call2.timer) clearTimeout(call2.timer);
        reject(errorOf(e));
      });
    });
    return result as T;
  }

  /**
   * Belirtilen metoda ait bekleyen istekleri reddeder.
   *
   * `session/cancel` bildirimi ajan tarafından yutulursa (yanıt gelmezse)
   * turu yerel olarak kapatmak için kullanılır — süreç öldürülmez, oturum yaşar.
   */
  abortPending(method: string, message = 'acp: istek iptal edildi'): number {
    let count = 0;
    for (const [id, call] of this.pending) {
      if (call.method !== method) continue;
      this.pending.delete(id);
      if (call.timer) clearTimeout(call.timer);
      call.reject(new AcpError(message, ACP_ERROR.requestCancelled));
      count++;
    }
    return count;
  }

  /** Bildirim gönderir (yanıt beklenmez). */
  async notify(method: string, params?: unknown): Promise<void> {
    if (this.closed) return;
    await this.transport.send(JSON.stringify(createNotification(method, params)));
  }

  /** Kapanışta bekleyen tüm çağrıları reddeder. */
  private failAll(reason: Error): void {
    this.readLoopError = reason;
    for (const [id, call] of this.pending) {
      this.pending.delete(id);
      if (call.timer) clearTimeout(call.timer);
      call.reject(reason);
    }
    for (const listener of this.closeListeners) {
      try {
        listener(reason);
      } catch {
        // dinleyici hatası yoksay
      }
    }
  }

  /** Kapanış olayına abone ol (ajan süreci öldüğünde oturumu işaretlemek için). */
  onClose(listener: (reason: Error) => void): void {
    this.closeListeners.push(listener);
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.failAll(new AcpError('acp: istemci kapatıldı', ACP_ERROR.requestCancelled));
    await this.transport.close().catch(() => {});
  }
}
