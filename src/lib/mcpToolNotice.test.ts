import { describe, expect, it } from 'vitest';
import { mcpBudgetLimit, mcpBudgetNotice } from './mcpToolNotice';
import type { McpToolBudgetReport } from './engine/mcp/pool';
import { mcpToolBudgetFor } from './engine/toolBudget';

function report(
  servers: Array<{ name: string; tokens: number; toolCount?: number }>,
): McpToolBudgetReport {
  const total = servers.reduce((a, s) => a + s.tokens, 0);
  const count = servers.reduce((a, s) => a + (s.toolCount ?? 1), 0);
  return {
    total,
    toolCount: count,
    servers: servers.map((s, i) => ({
      id: `mcp_${i}`,
      name: s.name,
      toolCount: s.toolCount ?? 1,
      tokens: s.tokens,
    })),
    budget: { total, count, byName: {}, byPrefix: [] },
  };
}

describe('Faz A — MCP bütçe uyarı satırı', () => {
  it('bütçe aşılmadıysa sessiz', () => {
    expect(mcpBudgetNotice(report([{ name: 's', tokens: 120 }]), 200_000)).toBeNull();
    expect(mcpBudgetNotice(report([]), 200_000)).toBeNull();
  });

  it('bütçe aşılınca token ve sunucu kırılımını gösterir', () => {
    const line = mcpBudgetNotice(
      report([
        { name: 'dosya', tokens: 3200, toolCount: 12 },
        { name: 'db', tokens: 1800, toolCount: 5 },
      ]),
      200_000,
    );
    expect(line).toContain('mcp');
    expect(line).toContain('5k');
    expect(line).toContain('dosya');
    expect(line).toContain('3.2k');
  });

  it('en fazla 3 sunucu listeler, kalanı +N ile belirtir', () => {
    const line = mcpBudgetNotice(
      report([
        { name: 'a', tokens: 2000 },
        { name: 'b', tokens: 1500 },
        { name: 'c', tokens: 1000 },
        { name: 'd', tokens: 900 },
        { name: 'e', tokens: 800 },
      ]),
      200_000,
    );
    expect(line).toContain('a');
    expect(line).not.toContain('d:');
    expect(line).toContain('+2');
  });

  it('küçük pencerede daha erken uyarır', () => {
    const small = report([{ name: 's', tokens: 900 }]);
    expect(mcpBudgetNotice(small, 200_000)).toBeNull();
    expect(mcpBudgetNotice(small, 8_000)).not.toBeNull();
  });

  it('bütçe limiti tek kaynaktan', () => {
    expect(mcpBudgetLimit(200_000)).toBe(mcpToolBudgetFor(200_000));
  });
});
