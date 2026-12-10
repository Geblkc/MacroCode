/**
 * Faz A — Tool şeması token bütçesi (saf, UI'dan bağımsız).
 *
 * **Sorun:** `mcpToolsForAgent()` her istekte tüm etkin MCP sunucularının araç
 * tanımlarını tool listesine ekliyor. MCP sunucuları tipik olarak çok büyük JSON
 * şemaları döner (tek araç 500–2000 token olabilir). Bu maliyet **görünmüyordu**:
 * `filterAllowed` izin süzgeci vardı ama "tool şemaları kaç token yiyor"
 * sorusunun cevabı hiçbir yerde yoktu. Ölçmeden optimize edilemez.
 *
 * Bu modül yalnızca ÖLÇER: tahmini token sayısı (chars/4 — `tokens.ts` ile aynı
 * yaklaşım), sunucu/araç kırılımı ve pencereye göre ölçeklenen bir bütçe eşiği.
 * Karar (kesme/segmentleme) çağıranın işidir.
 */
import type { ToolDefinition } from './types';
import { approxTextTokens, UNKNOWN_MODEL_WINDOW } from './tokens';

/** Tool tanımının tahmini token maliyeti: ad + açıklama + JSON şema. */
export function toolSchemaTokens(def: ToolDefinition): number {
  // `name` de şemayla birlikte gönderilir; önemsiz olsa da hesaba katılır.
  return approxTextTokens(
    `${def.name}\n${def.description ?? ''}\n${safeStringify(def.parameters)}`,
  );
}

function safeStringify(value: unknown): string {
  try {
    return JSON.stringify(value ?? {}) ?? '{}';
  } catch {
    // Döngüsel/bozuk şema: ölçüm patlamasın, kaba bir tahmin yeter.
    return '{}';
  }
}

export interface ToolBudget {
  /** Tüm tanımların toplam tahmini token'ı. */
  total: number;
  /** Tanım sayısı. */
  count: number;
  /** Araç adı → tahmini token. */
  byName: Record<string, number>;
  /** Önek (ör. `mcp:<sunucu>:`) → tahmini token. Sıralama: azalan maliyet. */
  byPrefix: Array<{ prefix: string; tokens: number; count: number }>;
}

/**
 * Tool listesinin token bütçesini ölçer.
 *
 * `prefixOf` verilmezse `mcp:` adları `mcp:<sunucu>:` önekiyle gruplanır —
 * yani "hangi MCP sunucusu ne kadar bağlam yiyor" sorusu doğrudan cevaplanır.
 */
export function toolSchemaBudget(
  defs: readonly ToolDefinition[],
  prefixOf: (name: string) => string | null = mcpServerPrefix,
): ToolBudget {
  const byName: Record<string, number> = {};
  const groups = new Map<string, { tokens: number; count: number }>();
  let total = 0;
  for (const def of defs) {
    const tokens = toolSchemaTokens(def);
    total += tokens;
    byName[def.name] = (byName[def.name] ?? 0) + tokens;
    const prefix = prefixOf(def.name);
    if (!prefix) continue;
    const g = groups.get(prefix) ?? { tokens: 0, count: 0 };
    g.tokens += tokens;
    g.count += 1;
    groups.set(prefix, g);
  }
  const byPrefix = [...groups.entries()]
    .map(([prefix, g]) => ({ prefix, tokens: g.tokens, count: g.count }))
    .sort((a, b) => b.tokens - a.tokens || a.prefix.localeCompare(b.prefix));
  return { total, count: defs.length, byName, byPrefix };
}

/** `mcp:sunucu:araç` → `mcp:sunucu:` (MCP değilse null). */
export function mcpServerPrefix(name: string): string | null {
  if (!name.startsWith('mcp:')) return null;
  const parts = name.split(':');
  if (parts.length < 3) return null;
  return `mcp:${parts[1]}:`;
}

/**
 * MCP tool şemaları için önerilen üst sınır (token).
 *
 * Pencereye göre ölçeklenir: büyük pencerelerde %2, küçük pencerelerde daha
 * dar; mutlak tavan 4000 token. Bu bir **uyarı** eşiğidir — aşılınca istek
 * yine çalışır, kullanıcıya "bağlamın şu kadarını şemalar yiyor" denir.
 */
export const MCP_TOOL_BUDGET_TOKENS = 4000;

export function mcpToolBudgetFor(window: number): number {
  const win = window > 0 ? window : UNKNOWN_MODEL_WINDOW;
  // Çok küçük pencerede (ör. 8k) 4000 token şema kabul edilemez → %2 tabanı.
  return Math.max(500, Math.min(MCP_TOOL_BUDGET_TOKENS, Math.floor(win * 0.02)));
}

/** Bütçe aşıldı mı? (eşik altındaysa uyarı yok) */
export function isMcpSchemaBudgetExceeded(tokens: number, window: number): boolean {
  return tokens > mcpToolBudgetFor(window);
}
