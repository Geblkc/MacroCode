import { describe, expect, it } from 'vitest';
import { isProgressNotification } from './protocol';
import {
  MCP_DEFAULT_IDLE_TIMEOUT_MS,
  MCP_TOTAL_TIMEOUT_MS,
  mcpReadBudget,
  mcpTotalTimeoutMs,
} from './timeouts';

describe('MCP zaman aşımları — Aşama 2', () => {
  it('varsayılanlar 120 sn boşta / 10 dk toplam', () => {
    expect(MCP_DEFAULT_IDLE_TIMEOUT_MS).toBe(120_000);
    expect(MCP_TOTAL_TIMEOUT_MS).toBe(600_000);
    expect(mcpTotalTimeoutMs(120_000)).toBe(600_000);
    expect(mcpTotalTimeoutMs(600_000)).toBe(600_000);
  });

  it('bütçe iki sınırın küçüğüdür', () => {
    expect(mcpReadBudget(1_000, 0, 0, 120_000, 600_000)).toEqual({ budgetMs: 119_000 });
    expect(mcpReadBudget(60_000, 0, 0, 120_000, 600_000)).toEqual({ budgetMs: 60_000 });
  });

  it('boşta kalma ve toplam sınır ayrı hata verir', () => {
    expect(mcpReadBudget(120_000, 0, 0, 120_000, 600_000)).toEqual({ expired: 'idle' });
    expect(mcpReadBudget(600_000, 599_000, 0, 120_000, 600_000)).toEqual({ expired: 'total' });
  });

  it('progress sonrası sayaç sıfırlanır', () => {
    const now = 119_000;
    expect(mcpReadBudget(now, 0, 0, 120_000, 600_000)).toEqual({ budgetMs: 1_000 });
    // Sunucu progress gönderdi → idleStartedAt = now.
    expect(mcpReadBudget(now + 60_000, now, 0, 120_000, 600_000)).toEqual({
      budgetMs: 60_000,
    });
  });

  it('progress bildirimi algılanır', () => {
    expect(isProgressNotification({ jsonrpc: '2.0', method: 'notifications/progress' })).toBe(true);
    expect(isProgressNotification({ jsonrpc: '2.0', id: 1, result: {} })).toBe(false);
    expect(isProgressNotification(null)).toBe(false);
  });
});
