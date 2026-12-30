import { afterEach, describe, expect, it } from 'vitest';
import { useSettingsStore } from '../../store/settings';
import { blankDraft, draftFromStore } from './draft';
import { dirtyTabs } from './types';

const initial = useSettingsStore.getState();

afterEach(() => {
  useSettingsStore.setState(initial, false);
});

describe('draftFromStore — store → taslak kopyalaması', () => {
  it('kapalı sağlayıcıları taslağa taşır', () => {
    const base = useSettingsStore.getState();
    useSettingsStore.setState({ disabledProviders: ['openai', 'anthropic'] }, false);
    const draft = draftFromStore(useSettingsStore.getState());
    expect(draft.disabledProviders).toEqual(['openai', 'anthropic']);
    // Kaydedilmemiş değişiklik yok: açılışta "Kaydet" kapalı kalmalı.
    expect(dirtyTabs(draft, draftFromStore(useSettingsStore.getState()))).toEqual([]);
    // Temel alanlar bozulmamış olmalı.
    expect(draft.currentModel).toBe(base.currentModel);
  });

  it('tüm kalıcı ayarları varsayılan yerine store değeriyle doldurur', () => {
    useSettingsStore.setState(
      {
        disabledProviders: ['gemini'],
        baseUrlOverride: { openai: 'https://proxy.example/v1' },
        activeEndpointId: 'ep-1',
        currentModel: 'custom-model',
        customModels: [
          {
            id: 'custom-model',
            name: 'Custom',
            provider: 'openai',
            contextWindow: 8000,
            maxOutput: 1000,
            capabilities: { tools: true, vision: false, reasoning: false },
          },
        ],
        disabledModels: ['m1'],
        modelParams: { m1: { temperature: 0.5 } },
        fallbackModel: 'm2',
        prices: { m1: { input: 1, output: 2 } },
        systemPrompt: 'sys',
        fontSize: 16,
        summarizerProvider: 'openai',
        summarizerModel: 'sum-1',
        showThinking: false,
        cachePrompts: false,
        customAllowList: ['echo hi'],
        commandPolicy: 'readonly',
        execTimeoutMs: 45_000,
        mcpTimeoutMs: 30_000,
        agentMaxSteps: 7,
        teamBudgetTokens: 50000,
        teamBudgetUsd: 2.5,
        auditEnabled: false,
        offlineMode: true,
        disableCatalogRefresh: true,
        contrast: 'high',
        uiFont: 'mono',
        clockFormat: '12h',
        showTimestamps: false,
        hiddenDockTabs: ['browser'],
        chatBackground: 'grid',
        chatBackgroundColor: 'cyan',
        chatBackgroundOpacity: 80,
        chatBackgroundBlur: 12,
        motionLevel: 'off',
        messageAnimation: 'fade',
        language: 'tr',
      },
      false,
    );
    const s = useSettingsStore.getState();
    const d = draftFromStore(s);
    expect(d.disabledProviders).toEqual(['gemini']);
    expect(d.baseUrlOverride).toEqual({ openai: 'https://proxy.example/v1' });
    expect(d.activeEndpointId).toBe('ep-1');
    expect(d.currentModel).toBe('custom-model');
    expect(d.customModels).toHaveLength(1);
    expect(d.disabledModels).toEqual(['m1']);
    expect(d.modelParams).toEqual({ m1: { temperature: 0.5 } });
    expect(d.fallbackModel).toBe('m2');
    expect(d.prices).toEqual({ m1: { input: 1, output: 2 } });
    expect(d.systemPrompt).toBe('sys');
    expect(d.fontSize).toBe(16);
    expect(d.summarizerProvider).toBe('openai');
    expect(d.summarizerModel).toBe('sum-1');
    expect(d.showThinking).toBe(false);
    expect(d.cachePrompts).toBe(false);
    expect(d.customAllowList).toEqual(['echo hi']);
    expect(d.commandPolicy).toBe('readonly');
    expect(d.execTimeoutMs).toBe(45_000);
    expect(d.mcpTimeoutMs).toBe(30_000);
    expect(d.agentMaxSteps).toBe(7);
    expect(d.auditEnabled).toBe(false);
    expect(d.offlineMode).toBe(true);
    expect(d.disableCatalogRefresh).toBe(true);
    expect(d.contrast).toBe('high');
    expect(d.uiFont).toBe('mono');
    expect(d.clockFormat).toBe('12h');
    expect(d.showTimestamps).toBe(false);
    expect(d.hiddenDockTabs).toEqual(['browser']);
    expect(d.chatBackground).toBe('grid');
    expect(d.chatBackgroundColor).toBe('cyan');
    expect(d.chatBackgroundOpacity).toBe(80);
    expect(d.chatBackgroundBlur).toBe(12);
    expect(d.motionLevel).toBe('off');
    expect(d.messageAnimation).toBe('fade');
    expect(d.language).toBe('tr');
  });

  it('blankDraft varsayılanları store varsayılanlarıyla uyumlu', () => {
    const b = blankDraft();
    expect(b.disabledProviders).toEqual([]);
    expect(b.chatBackground).toBe('none');
    expect(b.commandPolicy).toBe('ask');
  });

  it('commandPolicy değişikliği advanced sekmesini kirli yapar', () => {
    const base = draftFromStore(useSettingsStore.getState());
    const changed = { ...base, commandPolicy: 'off' as const };
    expect(dirtyTabs(changed, base)).toContain('advanced');
  });
});
