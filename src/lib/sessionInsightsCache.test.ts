import { describe, expect, it, beforeEach } from 'vitest';
import {
  clearSessionInsightsCache,
  countToolCalls,
  dropSessionInsights,
  getSessionInsights,
  sessionInsightsCacheSize,
  sessionTitle,
} from './sessionInsightsCache';
import type { Message } from '../types';

function msg(id: string, content: string): Message {
  return { id, role: 'user', content, timestamp: 1 };
}

const messages: Message[] = [msg('m1', 'merhaba')];
const PRICES: Record<string, never> = {};
const CUSTOMS: never[] = [];

function key(over: Partial<Parameters<typeof getSessionInsights>[0]> = {}) {
  return {
    sessionId: 's1',
    rev: 0,
    messageCount: messages.length,
    messages,
    model: 'claude-sonnet-4-5',
    prices: PRICES,
    customModels: CUSTOMS,
    ...over,
  };
}

describe('sessionInsightsCache', () => {
  beforeEach(() => clearSessionInsightsCache());

  it('aynı anahtarda aynı nesne referansını döner (yeniden hesaplamaz)', () => {
    const a = getSessionInsights(key());
    const b = getSessionInsights(key());
    expect(b).toBe(a);
    expect(b.insights).toBe(a.insights);
    expect(sessionInsightsCacheSize()).toBe(1);
  });

  it('usageRevision artınca yeniden hesaplar', () => {
    const a = getSessionInsights(key({ rev: 0 }));
    const b = getSessionInsights(key({ rev: 1 }));
    expect(b).not.toBe(a);
  });

  it('mesaj listesi referansı aynı kalsa bile sayı değişince tazeler', () => {
    const a = getSessionInsights(key({ messageCount: 1 }));
    const b = getSessionInsights(key({ messageCount: 2 }));
    expect(b).not.toBe(a);
  });

  it('prices referansı değişince tazeler', () => {
    const a = getSessionInsights(key({ prices: {} }));
    const b = getSessionInsights(key({ prices: {} }));
    expect(b).not.toBe(a);
  });

  it('oturum ayrı ayrı önbelleklenir ve dropSessionInsights düşürür', () => {
    getSessionInsights(key({ sessionId: 's1' }));
    getSessionInsights(key({ sessionId: 's2' }));
    expect(sessionInsightsCacheSize()).toBe(2);
    dropSessionInsights('s1');
    expect(sessionInsightsCacheSize()).toBe(1);
  });

  it('Faz 7 (P0-D): TaskHeader başlık + araç sayacı önbellekten gelir', () => {
    const msgs: Message[] = [
      { id: 'u1', role: 'user', content: 'ilk satır\nikinci satır', timestamp: 1 },
      {
        id: 'a1',
        role: 'assistant',
        content: '',
        timestamp: 2,
        toolCalls: [
          { id: 'c1', name: 'read_file', args: {} },
          { id: 'c2', name: 'exec', args: {} },
        ],
      },
      { id: 'u2', role: 'user', content: 'sonra', timestamp: 3 },
    ];
    const entry = getSessionInsights(key({ messages: msgs, messageCount: msgs.length }));
    expect(entry.title).toBe('ilk satır');
    expect(entry.toolCallCount).toBe(2);
  });

  it('countToolCalls yalnız asistan çağrılarını sayar', () => {
    const msgs: Message[] = [
      { id: 'u1', role: 'user', content: 'x', timestamp: 1 },
      {
        id: 'a1',
        role: 'assistant',
        content: '',
        timestamp: 2,
        toolCalls: [{ id: 'c1', name: 'read_file', args: {} }],
      },
      { id: 's1', role: 'system', content: 'x', timestamp: 3, toolCallId: 'c1' },
    ];
    expect(countToolCalls(msgs)).toBe(1);
    expect(countToolCalls([])).toBe(0);
  });

  it('sessionTitle ilk anlamlı kullanıcı mesajının tek satırını döndürür', () => {
    expect(sessionTitle([{ id: 'a', role: 'assistant', content: 'selam', timestamp: 1 }])).toBe('');
    expect(
      sessionTitle([
        { id: 'u0', role: 'user', content: '   ', timestamp: 1 },
        { id: 'u1', role: 'user', content: '  başlık\nkalan', timestamp: 2 },
      ]),
    ).toBe('başlık');
  });
});
