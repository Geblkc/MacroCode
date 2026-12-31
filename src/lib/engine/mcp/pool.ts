/**
 * Faz 5 — MCP istemci havuzu + agent bağlantısı.
 * `configureMcp` her agent gönderiminde kurulur; `runMcpTool` tool çalıştırır.
 * Bağlantı hatasında sunucu sessizce atlanır (agent azaltılmış setle sürer).
 *
 * Faz 3 (çok-köklü çalışma) — **kök başına bağlam + bağlantı**:
 * Artık aynı anda birden çok workspace açık olabiliyor; her kök kendi MCP
 * bağlamına (servers/secrets/root/timeout) ve kendi havuz girdilerine sahip.
 * Havuz anahtarı `${sunucu}\u0000${kök}` olduğu için A kökünün stdio süreci
 * B kökünün cwd'siyle ezilmiyor. Parametresiz çağrılar (eski imza) **son
 * yapılandırılan** köke düşer — mevcut çağrı yerleri bozulmaz.
 */
import { McpClient, type McpTransport } from './client';
import { createHttpTransport } from './transports/http';
import { createStdioTransport } from './transports/stdio';
import { parseMcpName, toToolDefinitions } from './registry';
import { MCP_DEFAULT_IDLE_TIMEOUT_MS, mcpTotalTimeoutMs } from './timeouts';
import { toolSchemaBudget, type ToolBudget } from '../toolBudget';
import { logInfo } from '../../logger';
import { normalizeScope, scopeKey } from '../../workspaceScope';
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
  /** Faz 10 — son kullanım (boşta eviction için); araç listeleme/çağrıda tazelenir. */
  lastUsed: number;
  fingerprint: string;
}

const LIST_TTL_MS = 5 * 60 * 1000;

/**
 * Faz 10 — MCP havuzu boşta eviction (RAM). Stdio MCP sunucuları alt süreç
 * tutar; `pruneMcpPool` yalnız ayar değişince çalışıyordu, kullanılmayan
 * kökün süreçleri uygulama kapanana kadar açık kalabiliyordu.
 */
export const MCP_POOL_IDLE_TIMEOUT_MS = 10 * 60 * 1000;
const MCP_POOL_SWEEP_INTERVAL_MS = 60 * 1000;

type TimerHandle = ReturnType<typeof setTimeout>;
let idleTimer: TimerHandle | null = null;

function clearIdleTimer(): void {
  if (!idleTimer) return;
  clearTimeout(idleTimer);
  idleTimer = null;
}

function scheduleIdleSweep(): void {
  if (idleTimer) return;
  idleTimer = setTimeout(() => {
    idleTimer = null;
    void sweepIdleMcpPool().finally(() => {
      if (pool.size > 0) scheduleIdleSweep();
    });
  }, MCP_POOL_SWEEP_INTERVAL_MS);
  // Node/vitest: zamanlayıcı süreci asılı tutmasın (tarayıcıda no-op).
  (idleTimer as unknown as { unref?: () => void }).unref?.();
}

const EMPTY_CONTEXT: McpContext = { servers: [], secrets: {} };

/** Kök anahtarı → bağlam. `scopeKey('')` = klasörsüz/tek-köklü varsayılan. */
const contexts = new Map<string, McpContext>();
/** Parametresiz çağrıların düştüğü kök (son `configureMcp`). */
let lastKey = '';

/**
 * Kök anahtarı → (sunucu id'si → havuz girdisi).
 *
 * İç içe Map bilinçli: tek dize anahtarı (`${sunucu}\0${kök}`) kök/sunucu
 * ayrımını bir ayırıcı karaktere bağlardı; kullanıcı ayarından gelen bir
 * sunucu id'si ayırıcı içerirse eşleşme bozulurdu. İç içe Map'ta böyle bir
 * varsayım yok, ayrıca kök başına süzme O(1) erişimle yapılır.
 */
const pool = new Map<string, Map<string, PooledEntry>>();

function poolFor(key: string): Map<string, PooledEntry> {
  let entries = pool.get(key);
  if (!entries) {
    entries = new Map<string, PooledEntry>();
    pool.set(key, entries);
  }
  return entries;
}

function pooledEntry(key: string, serverId: string): PooledEntry | undefined {
  return pool.get(key)?.get(serverId);
}

function dropPooled(key: string, serverId: string): PooledEntry | undefined {
  const entries = pool.get(key);
  const entry = entries?.get(serverId);
  if (!entries || !entry) return undefined;
  entries.delete(serverId);
  if (entries.size === 0) {
    pool.delete(key);
    if (pool.size === 0) clearIdleTimer();
  }
  return entry;
}

/**
 * Faz 10 — boşta kalmış havuz girdilerini kapatır (son kullanımı
 * `idleMs`'ten eski). Periyodik zamanlayıcı + testlerden doğrudan çağrılır.
 */
export async function sweepIdleMcpPool(
  now: number = Date.now(),
  idleMs: number = MCP_POOL_IDLE_TIMEOUT_MS,
): Promise<number> {
  const stale: PooledEntry[] = [];
  for (const { key, serverId, entry } of allPooled()) {
    if (now - entry.lastUsed > idleMs) {
      dropPooled(key, serverId);
      stale.push(entry);
    }
  }
  for (const entry of stale) {
    await entry.client.close().catch(() => {});
  }
  if (pool.size === 0) clearIdleTimer();
  return stale.length;
}

function allPooled(): Array<{ key: string; serverId: string; entry: PooledEntry }> {
  const out: Array<{ key: string; serverId: string; entry: PooledEntry }> = [];
  for (const [key, entries] of pool) {
    for (const [serverId, entry] of entries) out.push({ key, serverId, entry });
  }
  return out;
}

/** Bir kökün bağlam anahtarı. `root` yoksa son yapılandırılan kök. */
function keyOf(root?: string): string {
  return typeof root === 'string' ? scopeKey(normalizeScope(root)) : lastKey;
}

/**
 * Verilen kökün bağlamı. `root` verilmezse son yapılandırılan kök okunur
 * (tekil kök davranışı birebir korunur).
 */
export function mcpContext(root?: string): McpContext {
  return contexts.get(keyOf(root)) ?? EMPTY_CONTEXT;
}

/**
 * Bağlamı köküne kaydeder. Aynı kök için sonraki çağrı öncekinin yerine
 * geçer (ayar değişimi tek çağrıda yansır).
 */
export function configureMcp(ctx: McpContext): void {
  // `keyOf` **kullanılmaz**: `ctx.root` tanımsızsa `lastKey`'i döndürürdü,
  // oysa bağlam köksüz (UNSCOPED `''`) kovasına yazılmalı.
  const key = scopeKey(normalizeScope(ctx.root));
  contexts.set(key, ctx);
  lastKey = key;
}

function fingerprint(srv: McpServerConfig, ctx: McpContext): string {
  return JSON.stringify({
    t: srv.transport,
    u: srv.url ?? '',
    c: srv.command ?? '',
    a: srv.args ?? [],
    e: srv.enabled,
    // O7: secret seti bağlanmayı etkiler — eski cache yanlış env ile konuşmasın.
    // (Kök artık havuz anahtarında; `r:` alanına gerek yok.)
    s: Object.keys(ctx.secrets[srv.id] ?? {}).sort(),
  });
}

function shortName(namespaced: string): string {
  const p = parseMcpName(namespaced);
  return p ? p.tool : namespaced;
}

function mcpLimits(ctx: McpContext): { idleMs: number; totalMs: number } {
  const idleMs = ctx.timeoutMs ?? MCP_DEFAULT_IDLE_TIMEOUT_MS;
  return { idleMs, totalMs: mcpTotalTimeoutMs(idleMs) };
}

function transportFor(srv: McpServerConfig, ctx: McpContext): McpTransport {
  if (ctx.transportFactory) return ctx.transportFactory(srv);
  const { idleMs, totalMs } = mcpLimits(ctx);
  if (srv.transport === 'stdio') {
    return createStdioTransport({
      serverId: srv.id,
      command: srv.command ?? '',
      args: srv.args ?? [],
      env: ctx.secrets[srv.id],
      root: ctx.root,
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

async function ensureListed(
  srv: McpServerConfig,
  ctx: McpContext,
  key: string,
): Promise<PooledEntry> {
  const fp = fingerprint(srv, ctx);
  const cached = pooledEntry(key, srv.id);
  if (cached && cached.fingerprint === fp && Date.now() - cached.listedAt < LIST_TTL_MS) {
    cached.lastUsed = Date.now();
    return cached;
  }
  if (cached) {
    dropPooled(key, srv.id);
    await cached.client.close().catch(() => {});
  }
  const { idleMs, totalMs } = mcpLimits(ctx);
  const client = new McpClient(transportFor(srv, ctx), {
    timeoutMs: idleMs,
    maxTotalMs: totalMs,
  });
  try {
    await client.initialize();
    const tools = filterAllowed(srv, toToolDefinitions(srv.id, await client.listTools()));
    const now = Date.now();
    const entry: PooledEntry = {
      client,
      tools,
      tokens: toolSchemaBudget(tools).total,
      listedAt: now,
      lastUsed: now,
      fingerprint: fp,
    };
    poolFor(key).set(srv.id, entry);
    scheduleIdleSweep();
    return entry;
  } catch (e) {
    // O7: bağlantı kurulumu yarım kalanı derhal kapat (stdio child öksüz
    // kalmasın); Rust `mcp_kill` transport close'ta tetiklenir.
    dropPooled(key, srv.id);
    await client.close().catch(() => {});
    throw e;
  }
}

/**
 * Ayarlardan kaldırılan ya da devre dışı bırakılan sunucuların havuz
 * girdilerini kapatır. Bu olmadan `ensureListed`'a hiç uğramayan sunucunun
 * stdio süreci uygulama kapanana kadar açık kalıyordu (süreç sızıntısı).
 *
 * Faz 3: kapatma **tüm kökler** için yapılır — sunucu ayarlardan kalktıysa
 * hiçbir kökte açık kalmamalı.
 */
export async function pruneMcpPool(activeIds: Iterable<string>): Promise<void> {
  const keep = new Set(activeIds);
  const dropped: PooledEntry[] = [];
  for (const { key, serverId, entry } of allPooled()) {
    if (!keep.has(serverId)) {
      dropPooled(key, serverId);
      dropped.push(entry);
    }
  }
  for (const entry of dropped) {
    await entry.client.close().catch(() => {});
  }
  // NOT: `contexts` bilinçli olarak budanmaz. `activeIds` yalnız **etkin**
  // sunucuları içerir (settings.ts); burada bağlamı süzmek devre dışı bir
  // sunucuyu diğer köklerin bağlamından da silerdi. Bağlamlar zaten her turda
  // `configureMcp` ile tazelenir — havuz girdilerini kapatmak yeterlidir.
}

/** Yalnız bu kökün havuzunda, o kökün etkin sunucuları kalır. */
async function pruneInactiveServers(ctx: McpContext, key: string): Promise<void> {
  const keep = new Set(ctx.servers.filter((s) => s.enabled).map((s) => s.id));
  const entries = pool.get(key);
  if (!entries) return;
  const dropped: PooledEntry[] = [];
  for (const [serverId, entry] of entries) {
    if (!keep.has(serverId)) {
      entries.delete(serverId);
      dropped.push(entry);
    }
  }
  if (entries.size === 0) pool.delete(key);
  for (const entry of dropped) {
    await entry.client.close().catch(() => {});
  }
}

/** Agent isteğine eklenecek MCP tool tanımları (düşen sunucu atlanır). */
export async function mcpToolsForAgent(root?: string): Promise<ToolDefinition[]> {
  const key = keyOf(root);
  const ctx = contexts.get(key) ?? EMPTY_CONTEXT;
  await pruneInactiveServers(ctx, key);
  // Sunucular birbirinden bağımsız: ilk (soğuk) listelemeyi sırayla beklemek
  // yerine paralel yap; çıktı sırası sunucu sırasıyla korunur.
  const perServer = await Promise.all(
    ctx.servers.map(async (srv): Promise<ToolDefinition[]> => {
      if (!srv.enabled) return [];
      try {
        return (await ensureListed(srv, ctx, key)).tools;
      } catch {
        return []; // Sunucu düşerse sessiz geç.
      }
    }),
  );
  return perServer.flat();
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
export async function mcpToolBudget(root?: string): Promise<McpToolBudgetReport> {
  const key = keyOf(root);
  const ctx = contexts.get(key) ?? EMPTY_CONTEXT;
  const servers: McpServerBudget[] = [];
  const allTools: ToolDefinition[] = [];
  for (const srv of ctx.servers) {
    if (!srv.enabled) continue;
    try {
      const entry = await ensureListed(srv, ctx, key);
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
 *
 * Faz 3: `root` verilirse yalnız o kökün girdileri sayılır (köksüz çağrı son
 * yapılandırılan köke bakar) — iki kökün şema maliyeti birbirine karışmaz.
 */
export function mcpBudgetSnapshot(root?: string): McpToolBudgetReport {
  const key = keyOf(root);
  const ctx = contexts.get(key) ?? EMPTY_CONTEXT;
  const servers: McpServerBudget[] = [];
  const allTools: ToolDefinition[] = [];
  for (const srv of ctx.servers) {
    if (!srv.enabled) continue;
    const entry = pooledEntry(key, srv.id);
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
 *
 * Faz 3: `root` verilirse yalnız o kökün bağlantıları sayılır.
 */
export function peekMcpToolTokens(root?: string): number {
  let total = 0;
  const entries = pool.get(keyOf(root));
  if (entries) for (const entry of entries.values()) total += entry.tokens;
  return total;
}

/** `mcp:sunucu:araç` çağrısı. Tool-hatası throw edilir (agent isError işaretler). */
export async function runMcpTool(call: ToolCall, root?: string): Promise<string> {
  const parsed = parseMcpName(String(call.name));
  if (!parsed) throw new Error(`bozuk mcp adı: ${String(call.name)}`);
  const key = keyOf(root);
  const ctx = contexts.get(key) ?? EMPTY_CONTEXT;
  const srv = ctx.servers.find((s) => s.id === parsed.server && s.enabled);
  if (!srv) throw new Error(`mcp sunucusu yok/kapalı: ${parsed.server}`);
  if (srv.allowedTools && !srv.allowedTools.includes(parsed.tool)) {
    throw new Error(`mcp araç izni yok: ${parsed.tool}`);
  }
  let entry: PooledEntry;
  try {
    entry = await ensureListed(srv, ctx, key);
  } catch (e) {
    throw new Error(`mcp bağlanamadı (${srv.name}): ${e instanceof Error ? e.message : String(e)}`);
  }
  entry.lastUsed = Date.now();
  try {
    const res = await entry.client.callTool(
      parsed.tool,
      (call.args ?? {}) as Record<string, unknown>,
    );
    if (res.isError) throw new Error(res.text || 'araç hatası');
    return res.text || '(boş sonuç)';
  } catch (e) {
    // Bozuk bağlantıyı havuzdan düşür (sonraki çağrı yeniden bağlanır).
    dropPooled(key, srv.id);
    await entry.client.close().catch(() => {});
    throw e instanceof Error ? e : new Error(String(e));
  }
}

/** Tüm köklerin MCP bağlantılarını kapatır ve bağlam kaydını temizler. */
export async function closeMcpPool(): Promise<void> {
  clearIdleTimer();
  for (const { entry } of allPooled()) {
    await entry.client.close().catch(() => {});
  }
  pool.clear();
  contexts.clear();
  lastKey = '';
}
