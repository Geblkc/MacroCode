/**
 * Faz 5 — stdio MCP transport (Rust subprocess köprüsü).
 * WebView'da subprocess yok; satır-tabanlı JSON-RPC Rust üzerinden akar.
 * App çıkışında tüm child'lar öldürülür (RunEvent::Exit kancası lib.rs'te).
 *
 * Aşama 2: `notifications/progress` gelince boşta kalma sayacı sıfırlanır;
 * toplam süre ayrıca sınırlıdır (sonsuz progress akışı oturumu kilitlemez).
 */
import { invoke } from '@tauri-apps/api/core';
import { McpError, parseResponse, isResponseLike, isProgressNotification } from '../protocol';
import { mcpReadBudget, MCP_DEFAULT_IDLE_TIMEOUT_MS, mcpTotalTimeoutMs } from '../timeouts';
import type { McpTransport } from '../client';

export interface StdioTransportOptions {
  serverId: string;
  command: string;
  args?: string[];
  env?: Record<string, string>;
  /** Workspace kökü (cwd jail için). */
  root?: string;
  /** Boşta kalma zaman aşımı (ms); progress bildirimi sıfırlar. */
  timeoutMs?: number;
  /** Mutlak toplam sınır (ms). */
  maxTotalMs?: number;
}

/** Yanıt-benzeri satıra kadar okur; bildirim satırları atlanır. */
async function readResponse(
  procId: string,
  idleTimeoutMs: number,
  totalTimeoutMs: number,
): Promise<string> {
  const totalStartedAt = Date.now();
  let idleStartedAt = totalStartedAt;
  for (;;) {
    const budget = mcpReadBudget(
      Date.now(),
      idleStartedAt,
      totalStartedAt,
      idleTimeoutMs,
      totalTimeoutMs,
    );
    if ('expired' in budget) {
      throw new McpError(
        budget.expired === 'total'
          ? 'mcp: stdio toplam zaman aşımı'
          : 'mcp: stdio yanıt zaman aşımı',
      );
    }
    const line = await invoke<string>('mcp_read', {
      id: procId,
      timeoutMs: budget.budgetMs,
    });
    const t = line.trim();
    if (!t) continue;
    try {
      const v = JSON.parse(t) as { id?: unknown; method?: unknown };
      // İlerleme: boşta kalma sayacını sıfırla, okumaya devam et.
      if (isProgressNotification(v)) {
        idleStartedAt = Date.now();
        continue;
      }
      // id karışması kapatılır: sunucu İSTEĞİ (id + method) yanıt değildir;
      // desteklenmeyen istekler sessizce atlanır (tools/call yanıtı id eşleşmeli).
      if (isResponseLike(v)) {
        parseResponse(t);
        return t;
      }
      // Diğer bildirim satırı → atla, boşta kalma sayacını SIFIRLAMA.
    } catch (e) {
      if (e instanceof McpError) throw e;
      // Bozuk satır → atla.
    }
  }
}

export function createStdioTransport(opts: StdioTransportOptions): McpTransport {
  let procId: string | null = null;
  let closed = false;
  const idleTimeoutMs = opts.timeoutMs ?? MCP_DEFAULT_IDLE_TIMEOUT_MS;
  const totalTimeoutMs = opts.maxTotalMs ?? mcpTotalTimeoutMs(idleTimeoutMs);

  async function ensureSpawn(): Promise<string> {
    if (procId) return procId;
    if (closed) throw new McpError('mcp: transport kapalı');
    if (!opts.command.trim()) throw new McpError('mcp: sunucu komutu boş');
    procId = await invoke<string>('mcp_spawn', {
      command: opts.command,
      args: opts.args ?? [],
      env: opts.env ?? null,
      root: opts.root ?? null,
    });
    return procId;
  }

  return {
    async send(messageText: string): Promise<void> {
      const id = await ensureSpawn();
      try {
        await invoke('mcp_write', { id, data: messageText });
      } catch (e) {
        procId = null;
        throw new McpError(`mcp: yazma hatası: ${e instanceof Error ? e.message : String(e)}`);
      }
    },
    async read(): Promise<string> {
      const id = await ensureSpawn();
      try {
        return await readResponse(id, idleTimeoutMs, totalTimeoutMs);
      } catch (e) {
        if (e instanceof McpError) throw e;
        throw new McpError(`mcp: okuma hatası: ${e instanceof Error ? e.message : String(e)}`);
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
