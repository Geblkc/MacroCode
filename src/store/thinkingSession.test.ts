import { beforeEach, describe, expect, it } from 'vitest';
import { normalizePersistedSessions, useSessionStore } from './session';
import { useSettingsStore } from './settings';
import { DEFAULT_THINKING_BUDGETS } from '../lib/providers/thinking';

describe('oturum düşünme düzeyi', () => {
  beforeEach(() => {
    useSessionStore.setState({ sessions: [], activeSessionId: null });
    useSettingsStore.setState({
      defaultThinkingLevel: 'medium',
      modelThinkingLevels: {},
      thinkingBudgets: { ...DEFAULT_THINKING_BUDGETS },
      customModels: [],
      currentProvider: 'anthropic',
      currentModel: 'claude-opus-5-5',
    });
  });

  it('yeni oturum model varsayılanı yoksa medium ile açılır', () => {
    const s = useSessionStore.getState().createSession();
    expect(s.thinkingLevel).toBe('medium');
  });

  it('model bazlı varsayılan modele göre kırpılarak uygulanır', () => {
    useSettingsStore.setState({
      defaultThinkingLevel: 'high',
      modelThinkingLevels: { 'ollama/llama': 'high' },
      customModels: [
        {
          id: 'llama',
          provider: 'ollama',
          name: 'llama',
          capabilities: { tools: true, vision: false, reasoning: true },
        },
      ],
      currentProvider: 'ollama',
      currentModel: 'llama',
    });
    const s = useSessionStore.getState().createSession();
    expect(s.thinkingLevel).toBe('off');
  });

  it('setSessionThinkingLevel yazar, oturum değişimi diğerini etkilemez', () => {
    const a = useSessionStore.getState().createSession();
    const b = useSessionStore.getState().createSession();
    useSessionStore.getState().setSessionThinkingLevel(a.id, 'high');
    const sessions = useSessionStore.getState().sessions;
    expect(sessions.find((x) => x.id === a.id)?.thinkingLevel).toBe('high');
    expect(sessions.find((x) => x.id === b.id)?.thinkingLevel).toBe('medium');
  });

  it('model değişiminde yeni modele kırpılır', () => {
    const s = useSessionStore.getState().createSession();
    useSessionStore.getState().setSessionThinkingLevel(s.id, 'high');
    // Toggle-only model: high -> medium
    useSettingsStore.setState({
      customModels: [
        {
          id: 'toggle-c',
          provider: 'openai',
          name: 'toggle',
          capabilities: { tools: true, vision: false, reasoning: true },
          thinkingLevelMap: { medium: 'medium', low: null, minimal: null, high: null },
        },
      ],
    });
    useSessionStore.getState().updateSessionModel(s.id, { model: 'toggle-c' });
    const sess = useSessionStore.getState().sessions.find((x) => x.id === s.id)!;
    expect(sess.thinkingLevel).toBe('medium');
  });

  it('normalizePersistedSessions geçersiz thinkingLevel’ı atar', () => {
    const base = useSessionStore.getState().createSession();
    const out = normalizePersistedSessions([{ ...base, thinkingLevel: 'bozuk' as never }]);
    expect(out[0].thinkingLevel).toBeUndefined();
  });
});
