/**
 * ACP stdio transport — Rust subprocess köprüsü üzerinden satır tabanlı JSON-RPC.
 *
 * Okuma `mcp_read` ile **ham satır** döner: Rust tarafında filtre yoktur, bu
 * yüzden ajanın `session/update` bildirimleri ve istemci-yönlü istekleri de
 * (izin, fs, terminal) akar. Çerçeveleme/yönlendirme `client.ts`'tedir.
 *
 * WebView subprocess açamaz; süreç Rust'ta (`mcp_spawn`) doğar, app çıkışında
 * `McpState::kill_all` ile öldürülür (pencere kapanış kancası).
 */
import { invoke } from '@tauri-apps/api/core';
import type { AcpTransport } from '../client';

export interface AcpStdioTransportOptions {
  /** Tanılama için ajan kimliği (id üretimi Rust tarafında). */
  agentId: string;
  command: string;
  args?: string[];
  env?: Record<string, string>;
  /** Çalışma dizini (ajan sürecinin kökü). */
  cwd?: string;
  /** Tek satır okuma zaman aşımı (ms). */
  readTimeoutMs?: number;
}

/**
 * Tek satır okuma zaman aşımı.
 *
 * Dikkat: Rust tarafı okuma sırasında süreç kilidini tutar (`mcp_read`),
 * `mcp_kill` de aynı kilidi bekler. Bu yüzden değer **küçük** tutulur: süre
 * dolunca `AcpClient` okuma döngüsünde hatayı yutar ve yeniden okumaya devam
 * eder (bkz. `client.ts` `readLoop`), böylece kapatma/öldürme en kötü ihtimalle
 * bu kadar bekler. 300 sn'lik bir değer "Durdur"u 5 dakikaya kadar kilitlerdi.
 */
export const ACP_DEFAULT_READ_TIMEOUT_MS = 5_000;

export function createAcpStdioTransport(opts: AcpStdioTransportOptions): AcpTransport {
  let procId: string | null = null;
  let closed = false;
  const timeoutMs = opts.readTimeoutMs ?? ACP_DEFAULT_READ_TIMEOUT_MS;

  async function ensureSpawn(): Promise<string> {
    if (procId) return procId;
    if (closed) throw new Error('acp: transport kapalı');
    if (!opts.command.trim()) throw new Error('acp: ajan komutu boş');
    procId = await invoke<string>('mcp_spawn', {
      command: opts.command,
      args: opts.args ?? [],
      env: opts.env ?? null,
      root: opts.cwd ?? null,
    });
    return procId;
  }

  /** Süreci öldürür ve kimliği unutur (sızıntı koruması). */
  async function discard(id: string): Promise<void> {
    if (procId === id) procId = null;
    try {
      await invoke('mcp_kill', { id });
    } catch {
      // öldürme hatası sessiz — süreç zaten ölü olabilir
    }
  }

  return {
    async send(messageText: string): Promise<void> {
      const id = await ensureSpawn();
      try {
        await invoke('mcp_write', { id, data: messageText });
      } catch (e) {
        // Yazma başarısız: süreç yaşıyor olabilir → öldür ki Rust `procs`
        // tablosunda yuva işgal etmesin ve sonraki spawn yeni süreç açsın.
        await discard(id);
        throw new Error(`acp: yazma hatası: ${e instanceof Error ? e.message : String(e)}`);
      }
    },
    async read(): Promise<string> {
      const id = await ensureSpawn();
      try {
        return await invoke<string>('mcp_read', { id, timeoutMs });
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        // Akış kapandıysa süreç artık yok ve oturum ölmüştür: transport'u
        // KAPALI işaretle. Yeniden spawn etmek yeni bir süreç doğurur ama
        // `initialize`/`session/new` el sıkışması olmadan yanıt gelmeyeceği
        // için yeni prompt sonsuza dek asılı kalırdı.
        if (/akış kapandı/i.test(msg)) {
          procId = null;
          closed = true;
        }
        throw new Error(`acp: okuma hatası: ${msg}`);
      }
    },
    async close(): Promise<void> {
      closed = true;
      if (procId) {
        const id = procId;
        procId = null;
        try {
          await invoke('mcp_kill', { id });
        } catch {
          // kapanışta sessiz
        }
      }
    },
  };
}
