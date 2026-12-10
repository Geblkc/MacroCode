import { describe, expect, it } from 'vitest';
import {
  MCP_TOOL_BUDGET_TOKENS,
  isMcpSchemaBudgetExceeded,
  mcpServerPrefix,
  mcpToolBudgetFor,
  toolSchemaBudget,
  toolSchemaTokens,
} from './toolBudget';
import type { ToolDefinition } from './types';

function def(
  name: string,
  description = 'd',
  params: Record<string, unknown> = {},
): ToolDefinition {
  return { name: name as ToolDefinition['name'], description, parameters: params };
}

describe('Faz A — tool şeması token bütçesi', () => {
  it('tanım başına token: ad + açıklama + şema (chars/4)', () => {
    const d = def('oku', 'a'.repeat(100), { type: 'object' });
    const tokens = toolSchemaTokens(d);
    // 3 + 1 + 100 + 1 + JSON uzunluğu → /4; kesin sayı değil oran önemli.
    expect(tokens).toBeGreaterThan(25);
    expect(tokens).toBeLessThan(60);
  });

  it('döngüsel şemada patlamaz, kaba tahmin döner', () => {
    const cyclic: Record<string, unknown> = { type: 'object' };
    cyclic.self = cyclic;
    expect(() => toolSchemaTokens({ ...def('x'), parameters: cyclic })).not.toThrow();
    expect(toolSchemaTokens({ ...def('x'), parameters: cyclic })).toBeGreaterThan(0);
  });

  it('toplam + ada göre kırılım üretir', () => {
    const budget = toolSchemaBudget([def('a', 'x'.repeat(400)), def('b', 'y'.repeat(80))]);
    expect(budget.count).toBe(2);
    expect(budget.byName.a).toBeGreaterThan(budget.byName.b);
    expect(budget.total).toBe(budget.byName.a + budget.byName.b);
  });

  it('MCP adlarını sunucu önekine göre gruplar (azalan maliyet)', () => {
    const budget = toolSchemaBudget([
      def('mcp:kucuk:oku', 'k'),
      def('mcp:buyuk:ara', 'b'.repeat(4000)),
      def('mcp:buyuk:yaz', 'b'.repeat(4000)),
      def('read_file', 'çekirdek'),
    ]);
    expect(budget.byPrefix.map((p) => p.prefix)).toEqual(['mcp:buyuk:', 'mcp:kucuk:']);
    expect(budget.byPrefix[0].count).toBe(2);
    // Çekirdek araç hiçbir öneke girmez (MCP değil).
    expect(budget.byPrefix.some((p) => p.prefix.includes('read_file'))).toBe(false);
  });

  it('mcpServerPrefix yalnızca 3 parçalı MCP adlarını tanır', () => {
    expect(mcpServerPrefix('mcp:s:araç')).toBe('mcp:s:');
    expect(mcpServerPrefix('mcp:eksik')).toBeNull();
    expect(mcpServerPrefix('read_file')).toBeNull();
  });

  it('bütçe pencereye göre ölçeklenir ve 4000 tavanını aşmaz', () => {
    expect(mcpToolBudgetFor(200_000)).toBe(MCP_TOOL_BUDGET_TOKENS);
    expect(mcpToolBudgetFor(1_000_000)).toBe(MCP_TOOL_BUDGET_TOKENS);
    // Küçük pencere: %2 (8k → 160) ama taban 500.
    expect(mcpToolBudgetFor(8_000)).toBe(500);
    // 100k → %2 = 2000 (tavanın altında).
    expect(mcpToolBudgetFor(100_000)).toBe(2000);
    // Bilinmeyen pencere güvenli varsayılana düşer.
    expect(mcpToolBudgetFor(0)).toBe(MCP_TOOL_BUDGET_TOKENS);
  });

  it('eşik kontrolü', () => {
    expect(isMcpSchemaBudgetExceeded(1000, 200_000)).toBe(false);
    expect(isMcpSchemaBudgetExceeded(5000, 200_000)).toBe(true);
    expect(isMcpSchemaBudgetExceeded(900, 8_000)).toBe(true);
  });
});
