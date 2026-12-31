import { describe, expect, it } from 'vitest';
import {
  migrateLegacyModelParams,
  normalizeModelThinkingLevels,
  normalizeThinkingBudgets,
} from './settings';
import { DEFAULT_THINKING_BUDGETS } from '../lib/providers/thinking';

describe('thinking ayarları — migrasyon ve normalizasyon', () => {
  it('eski reasoningEffort kanonik seviyeye taşınır, eski alan temizlenir', () => {
    const out = migrateLegacyModelParams(
      {
        'claude-opus-5-5': { reasoningEffort: 'HIGH', temperature: 0.4 },
      },
      undefined,
    );
    expect(out.modelParams['claude-opus-5-5']).toEqual({ temperature: 0.4 });
    expect(out.modelThinkingLevels['anthropic/claude-opus-5-5']).toBe('high');
  });

  it('reasoningEnabled:false off, eksik effort medium olur', () => {
    const off = migrateLegacyModelParams(
      { 'claude-opus-5-5': { reasoningEnabled: false, reasoningEffort: 'high' } },
      undefined,
    );
    expect(off.modelThinkingLevels['anthropic/claude-opus-5-5']).toBe('off');
    const on = migrateLegacyModelParams(
      { 'claude-opus-5-5': { reasoningEnabled: true } },
      undefined,
    );
    expect(on.modelThinkingLevels['anthropic/claude-opus-5-5']).toBe('medium');
  });

  it('açık yeni kayıt eski kaydı ezer; thinkingBudget korunur', () => {
    const out = migrateLegacyModelParams(
      { 'claude-opus-5-5': { reasoningEffort: 'low', thinkingBudget: 4096 } },
      { 'anthropic/claude-opus-5-5': 'max' },
    );
    expect(out.modelThinkingLevels['anthropic/claude-opus-5-5']).toBe('max');
    expect(out.modelParams['claude-opus-5-5']).toEqual({ thinkingBudget: 4096 });
  });

  it('geçersiz düşünme ayarları varsayılana düşer', () => {
    expect(normalizeModelThinkingLevels({ 'a/b': 'bozuk', 'c/d': 'high' })).toEqual({
      'c/d': 'high',
    });
    expect(normalizeThinkingBudgets({ low: -5, high: 1000 })).toEqual({
      ...DEFAULT_THINKING_BUDGETS,
      high: 1000,
    });
  });
});
