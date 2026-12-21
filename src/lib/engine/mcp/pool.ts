/**
 * Faz 5 — MCP istemci havuzu + agent bağlantısı.
 * `configureMcp` her agent gönderiminde kurulur; `runMcpTool` tool çalıştırır.
 * Bağlantı hatasında sunucu sessizce atlanır (agent azaltılmış setle sürer).
 */
import { McpClient, type McpTransport } from './client';
import { createHttpTransport } from './transports/http';
import { createStdioTransport } from './transports/stdio';
import { parseMcpName, toToolDefinitions } from './registry';
import { MCP_DEFAULT_IDLE_TIMEOUT_MS, mcpTotalTimeoutMs } from './timeouts';
import { toolSchemaBudget, type ToolBudget } from '../toolBudget';
import { logInfo } from '../../logger';
import type { McpServerConfig } from '../../../types';
import type { ToolCall, ToolDefinition } from '../types';

export interface McpContext {
  servers: McpServerConfig[];
  secrets: Record<string, Record<string, string>>;
  root?: string;
  /** Boşta kalma zaman aşımı (ms); ayarlardan gelir, progress ile sıfırlanır. */
  timeoutMs?: number;
  /**
   * Test enjeksiyonu: gerçek transport yerine kullanılır. Üretimde tanımsızdır
   * (HTTP/stdio transport'ları `transportFor` kurar).
   */
  transportFactory?: (srv: McpServerConfig) => McpTransport;
}

interface PooledEntry {
  client: McpClient;
  tools: ToolDefinition[];
  /** Araç şemalarının tahmini token maliyeti (ölçüm; kesme kararı değil). */
  tokens: number;
  listedAt: number;
  fingerprint: string;
}

const LIST_TTL_MS = 5 * 60 * 1000;

const pool = new Map<string, PooledEntry>();
let context: McpContext = { servers: [], secrets: {} };

export function configureMcp(ctx: McpContext): void {
  context = ctx;
}

export function mcpContext(): McpContext {
  return context;
}

function fingerprint(srv: McpServerConfig): string {
  return JSON.stringify({
    t: srv.transport,
    u: srv.url ?? '',
    c: srv.command ?? '',
    a: srv.args ?? [],
    e: srv.enabled,
    // O7: kök (cwd jail) ve secret seti de bağlanmayı etkiler — eski cache
    // yanlış cwd/env ile konuşmasın; cache yenilenir.
    r: context.root ?? '',
    s: Object.keys(context.secrets[srv.id] ?? {}).sort(),
  });
}

function shortName(namespaced: string): string {
  const p = parseMcpName(namespaced);
  return p ? p.tool : namespaced;
}

function mcpLimits(): { idleMs: number; totalMs: number } {
  const idleMs = context.timeoutMs ?? MCP_DEFAULT_IDLE_TIMEOUT_MS;
  return { idleMs, totalMs: mcpTotalTimeoutMs(idleMs) };
}

function transportFor(srv: McpServerConfig): McpTransport {
  if (context.transportFactory) return context.transportFactory(srv);
  const { idleMs, totalMs } = mcpLimits();
  if (srv.transport === 'stdio') {
    return createStdioTransport({
      serverId: srv.id,
      command: srv.command ?? '',
      args: srv.args ?? [],
      env: context.secrets[srv.id],
      root: context.root,
      timeoutMs: idleMs,
      maxTotalMs: totalMs,
    });
  }
  return createHttpTransport({ url: srv.url ?? '', timeoutMs: idleMs, maxTotalMs: totalMs });
}

function filterAllowed(srv: McpServerConfig, tools: ToolDefinition[]): ToolDefinition[] {
  if (!srv.allowedTools) return tools;
  return tools.filter((t) => srv.allowedTools!.includes(shortName(t.name as string)));
}

async function ensureListed(srv: McpServerConfig): Promise<PooledEntry> {
  const fp = fingerprint(srv);
  const cached = pool.get(srv.id);
  if (cached && cached.fingerprint === fp && Date.now() - cached.listedAt < LIST_TTL_MS) {
    return cached;
  }
  if (cached) {
    pool.delete(srv.id);
    await cached.client.close().catch(() => {});
  }
  const { idleMs, totalMs } = mcpLimits();
  const client = new McpClient(transportFor(srv), {
    timeoutMs: idleMs,
    maxTotalMs: totalMs,
  });
  try {
    await client.initialize();
    const tools = filterAllowed(srv, toToolDefinitions(srv.id, await client.listTools()));
    const entry: PooledEntry = {
      client,
      tools,
      tokens: toolSchemaBudget(tools).total,
      listedAt: Date.now(),
      fingerprint: fp,
    };
    pool.set(srv.id, entry);
    return entry;
  } catch (e) {
    // O7: bağlantı kurulumu yarım kalanı derhal kapat (stdio child öksüz
    // kalmasın); Rust `mcp_kill` transport close'ta tetiklenir.
    pool.delete(srv.id);
    await client.close().catch(() => {});
    throw e;
  }
}

/**
 * Ayarlardan kaldırılan ya da devre dışı bırakılan sunucuların havuz
 * girdilerini kapatır. Bu olmadan `ensureListed`'a hiç uğramayan sunucunun
 * stdio süreci uygulama kapanana kadar açık kalıyordu (süreç sızıntısı).
 */
export async function pruneMcpPool(activeIds: Iterable<string>): Promise<void> {
  const keep = new Set(activeIds);
  const dropped: PooledEntry[] = [];
  for (const [id, entry] of pool) {
    if (!keep.has(id)) {
      pool.delete(id);
      dropped.push(entry);
    }
  }
  for (const entry of dropped) {
    await entry.client.close().catch(() => {});
  }
}

async function pruneInactiveServers(): Promise<void> {
  await pruneMcpPool(context.servers.filter((s) => s.enabled).map((s) => s.id));
}

/** Agent isteğine eklenecek MCP tool tanımları (düşen sunucu atlanır). */
export async function mcpToolsForAgent(): Promise<ToolDefinition[]> {
  await pruneInactiveServers();
  const out: ToolDefinition[] = [];
  for (const srv of context.servers) {
    if (!srv.enabled) continue;
    try {
      out.push(...(await ensureListed(srv)).tools);
    } catch {
      // Sunucu düşerse sessiz geç.
    }
  }
  return out;
}

export interface McpServerBudget {
  /** Sunucu id'si (`mcp_<slug>`). */
  id: string;
  /** Görünen ad (rapor/uyarı metni için). */
  name: string;
  /** Sunucunun sunduğu araç sayısı. */
  toolCount: number;
  /** Araç şemalarının tahmini token maliyeti. */
  tokens: number;
}

export interface McpToolBudgetReport {
  /** Tüm etkin sunucuların toplam tahmini şema token'ı. */
  total: number;
  toolCount: number;
  /** Maliyete göre azalan sırada sunucu kırılımı. */
  servers: McpServerBudget[];
  /** Tek tek araç maliyeti (ad → token); teşhis ve test için. */
  budget: ToolBudget;
}

/**
 * Faz A — "MCP tool şemaları kaç token yiyor?" sorusunun cevabı.
 *
 * `mcpToolsForAgent()` her istekte tüm etkin sunucuların araç tanımlarını
 * gönderiyor; bu tanımlar bağlamın görünmez bir parçası. Burada aynı yolu
 * (cache'li `ensureListed`) izleyip yalnızca **ölçüm** döneriz — hiçbir şeyi
 * kesmeyiz. Düşen sunucu raporda görünmez (agent'ın gördüğü set ile aynı).
 */
export async function mcpToolBudget(): Promise<McpToolBudgetReport> {
  const servers: McpServerBudget[] = [];
  const allTools: ToolDefinition[] = [];
  for (const srv of context.servers) {
    if (!srv.enabled) continue;
    try {
      const entry = await ensureListed(srv);
      allTools.push(...entry.tools);
      servers.push({
        id: srv.id,
        name: srv.name,
        toolCount: entry.tools.length,
        tokens: entry.tokens,
      });
    } catch {
      // Sunucu düşerse sessiz geç (mcpToolsForAgent ile aynı davranış).
    }
  }
  servers.sort((a, b) => b.tokens - a.tokens || a.name.localeCompare(b.name));
  const budget = toolSchemaBudget(allTools);
  const report: McpToolBudgetReport = {
    total: budget.total,
    toolCount: budget.count,
    servers,
    budget,
  };
  // Teşhis: maliyet ölçümü log'a düşer (kullanıcıya giden uyarıdan bağımsız).
  logInfo('mcp.tools.budget', {
    total: report.total,
    tools: report.toolCount,
    servers: servers.map((s) => `${s.name}:${s.toolCount}/${s.tokens}`).join(','),
  });
  return report;
}

/**
 * Faz 7 (P0-A) — havuzun **o anki** durumundan bütçe raporu (IPC/await yok).
 *
 * `mcpToolBudget()` her çağrıda tüm etkin sunucular için `ensureListed`'ı
 * yeniden dolaşır. Oysa `mcpToolsForAgent()` az önce aynı yolu yürümüş ve
 * havuzu doldurmuştur; ölçüm için ikinci kez beklemek gereksiz. Burada yalnız
 * havuzdaki girdiler toplanır — `mcpToolsForAgent()`'ın agent'a verdiği set ile
 * birebir aynı (listelenemeyen sunucu havuzda yoktur, raporda da yoktur).
 */
export function mcpBudgetSnapshot(): McpToolBudgetReport {
  const servers: McpServerBudget[] = [];
  const allTools: ToolDefinition[] = [];
  for (const srv of context.servers) {
    if (!srv.enabled) continue;
    const entry = pool.get(srv.id);
    if (!entry) continue;
    allTools.push(...entry.tools);
    servers.push({
      id: srv.id,
      name: srv.name,
      toolCount: entry.tools.length,
      tokens: entry.tokens,
    });
  }
  servers.sort((a, b) => b.tokens - a.tokens || a.name.localeCompare(b.name));
  const budget = toolSchemaBudget(allTools);
  return { total: budget.total, toolCount: budget.count, servers, budget };
}

/**
 * Havuzdaki (bağlı) sunucuların araç şeması token toplamı — IPC yapmaz.
 * Yeni bir liste çekmeden "şu an ne kadar ödüyoruz" göstergesi için.
 */
export function peekMcpToolTokens(): number {
  let total = 0;
  for (const entry of pool.values()) total += entry.tokens;
  return total;
}

/** `mcp:sunucu:araç` çağrısı. Tool-hatası throw edilir (agent isError işaretler). */
export async function runMcpTool(call: ToolCall): Promise<string> {
  const parsed = parseMcpName(String(call.name));
  if (!parsed) throw new Error(`bozuk mcp adı: ${String(call.name)}`);
  const srv = context.servers.find((s) => s.id === parsed.server && s.enabled);
  if (!srv) throw new Error(`mcp sunucusu yok/kapalı: ${parsed.server}`);
  if (srv.allowedTools && !srv.allowedTools.includes(parsed.tool)) {
    throw new Error(`mcp araç izni yok: ${parsed.tool}`);
  }
  let entry: PooledEntry;
  try {
    entry = await ensureListed(srv);
  } catch (e) {
    throw new Error(`mcp bağlanamadı (${srv.name}): ${e instanceof Error ? e.message : String(e)}`);
  }
  try {
    const res = await entry.client.callTool(
      parsed.tool,
      (call.args ?? {}) as Record<string, unknown>,
    );
    if (res.isError) throw new Error(res.text || 'araç hatası');
    return res.text || '(boş sonuç)';
  } catch (e) {
    // Bozuk bağlantıyı havuzdan düşür (sonraki çağrı yeniden bağlanır).
    pool.delete(srv.id);
    await entry.client.close().catch(() => {});
    throw e instanceof Error ? e : new Error(String(e));
  }
}

export async function closeMcpPool(): Promise<void> {
  for (const [, e] of pool) {
    await e.client.close().catch(() => {});
  }
  pool.clear();
}
