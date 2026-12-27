import { describe, expect, it } from 'vitest';
import {
  createTeamBudgetTracker,
  normalizeTeamBudgetLimits,
  teamBudgetExceededText,
  usageTokens,
} from './teamBudget';

describe('P1 — takım bütçe tavanları', () => {
  it('limit normalizasyonu: 0/negatif/bozuk kapalı, aşırı değer kırpılır', () => {
    expect(normalizeTeamBudgetLimits(null)).toEqual({});
    expect(normalizeTeamBudgetLimits({ maxTokens: 0, maxCostUsd: -5 })).toEqual({});
    expect(normalizeTeamBudgetLimits({ maxTokens: 'abc', maxCostUsd: NaN })).toEqual({});
    expect(normalizeTeamBudgetLimits({ teamBudgetTokens: 10.6, teamBudgetUsd: 0.25 })).toEqual({
      maxTokens: 11,
      maxCostUsd: 0.25,
    });
    const huge = normalizeTeamBudgetLimits({ maxTokens: 1e15, maxCostUsd: 1e9 });
    expect(huge.maxTokens).toBe(1_000_000_000);
    expect(huge.maxCostUsd).toBe(10_000);
  });

  it('usageTokens input+output+reasoning toplar, cache/negatif yok sayılmaz', () => {
    expect(usageTokens(undefined)).toBe(0);
    expect(usageTokens({ input: 100, output: 20, reasoning: 5, cacheRead: 900 })).toBe(125);
    expect(usageTokens({ input: -3, output: 10 })).toBe(10);
  });

  it('token tavanı aşımında exceeded=tokens; ekleme sonrası birikim korunur', () => {
    const t = createTeamBudgetTracker({ maxTokens: 100 });
    expect(t.snapshot()).toMatchObject({ tokens: 0, maxTokens: 100, exceeded: null });
    expect(t.add(60, 0).exceeded).toBeNull();
    const hit = t.add(40, 0);
    expect(hit).toMatchObject({ tokens: 100, maxTokens: 100, exceeded: 'tokens' });
    expect(t.snapshot().exceeded).toBe('tokens');
    expect(teamBudgetExceededText(hit)).toContain('100/100');
  });

  it('maliyet tavanı ayrı izlenir; limitsiz tracker hiç aşmaz', () => {
    const cost = createTeamBudgetTracker({ maxCostUsd: 0.5 });
    expect(cost.add(1000, 0.2).exceeded).toBeNull();
    const hit = cost.add(1000, 0.3);
    expect(hit).toMatchObject({ costUsd: 0.5, maxCostUsd: 0.5, exceeded: 'cost' });
    expect(teamBudgetExceededText(hit)).toContain('$0.5000/$0.50');
    const open = createTeamBudgetTracker({});
    expect(open.add(10_000_000, 1000).exceeded).toBeNull();
    // Bozuk delta sayacı bozmaz.
    expect(open.add(-5, Number.NaN).tokens).toBe(10_000_000);
  });
});
