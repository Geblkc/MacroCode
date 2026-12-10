/**
 * Faz A — MCP tool şeması bütçesi için kullanıcıya gösterilecek uyarı satırı.
 *
 * Neden ayrı modül? MCP şemaları bağlamın **görünmez** bir parçasıydı: hiçbir
 * yerde "bu istekte tool şemaları şu kadar token yiyor" yazmıyordu. Ölçüm
 * (`engine/toolBudget.ts` + `mcp/pool.mcpToolBudget`) saf; burada yalnızca
 * ölçümü metne çeviriyoruz (i18n) — böylece biçim test edilebilir kalıyor.
 */
import { t } from './i18n/core';
import { formatTokenCount } from './commands';
import type { McpToolBudgetReport } from './engine/mcp/pool';
import { isMcpSchemaBudgetExceeded, mcpToolBudgetFor } from './engine/toolBudget';

/**
 * Uyarı metnini üretir; bütçe aşılmadıysa `null` (sessiz).
 *
 * Metin en fazla 3 sunucu listeler (en pahalıdan) — terminal satırı kısa kalır;
 * geri kalanı `+N` ile belirtilir. Tam kırılım `Settings → MCP` ekranındadır.
 */
export function mcpBudgetNotice(
  report: McpToolBudgetReport,
  windowTokens: number,
  maxServers = 3,
): string | null {
  if (report.total <= 0 || !isMcpSchemaBudgetExceeded(report.total, windowTokens)) {
    return null;
  }
  const priced = report.servers.filter((s) => s.tokens > 0);
  const shown = priced.slice(0, maxServers).map((s) =>
    t('agent.mcpToolBudgetDetail', {
      name: s.name,
      tools: s.toolCount,
      tokens: formatTokenCount(s.tokens),
    }),
  );
  const rest = priced.length - shown.length;
  const servers = [...shown, ...(rest > 0 ? [`+${rest}`] : [])].join(' · ');
  return t('agent.mcpToolBudget', {
    tokens: formatTokenCount(report.total),
    servers,
  });
}

/** Bütçe eşiği (token) — gösterge/teşhis için tek kaynak. */
export function mcpBudgetLimit(windowTokens: number): number {
  return mcpToolBudgetFor(windowTokens);
}
