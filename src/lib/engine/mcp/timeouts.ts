/**
 * Aşama 2 — MCP istek zaman aşımları.
 *
 * İki ayrı sınır vardır:
 *  - `idle`: son ilerleme bildiriminden bu yana geçen süre. Sunucu
 *    `notifications/progress` gönderdikçe sayaç sıfırlanır.
 *  - `total`: isteğin başlangıcından itibaren mutlak üst sınır. Sonsuz
 *    progress akışının oturumu kilitlemesini engeller.
 */
export const MCP_DEFAULT_IDLE_TIMEOUT_MS = 120_000;
export const MCP_TOTAL_TIMEOUT_MS = 600_000;

/** Toplam sınır, kullanıcı boşta kalma süresini 10 dk'ya çıkardıysa ona uyar. */
export function mcpTotalTimeoutMs(idleTimeoutMs: number): number {
  return Math.max(MCP_TOTAL_TIMEOUT_MS, idleTimeoutMs);
}

export type McpTimeoutKind = 'idle' | 'total';

/**
 * Sonraki `mcp_read` çağrısı için bütçe. Saf fonksiyon — transport'larda ve
 * testlerde aynı hesaplama kullanılır.
 */
export function mcpReadBudget(
  now: number,
  idleStartedAt: number,
  totalStartedAt: number,
  idleTimeoutMs: number,
  totalTimeoutMs: number,
): { budgetMs: number } | { expired: McpTimeoutKind } {
  const totalLeft = totalTimeoutMs - (now - totalStartedAt);
  if (totalLeft <= 0) return { expired: 'total' };
  const idleLeft = idleTimeoutMs - (now - idleStartedAt);
  if (idleLeft <= 0) return { expired: 'idle' };
  return { budgetMs: Math.max(1, Math.min(totalLeft, idleLeft)) };
}
