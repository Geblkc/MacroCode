import { describe, expect, it } from 'vitest';
import type { Message } from '../types';
import { describeInterrupted, findInterruptedDelegations } from './teamRecovery';

const user = (content = 'selam'): Message => ({
  id: `u${Math.random().toString(36).slice(2)}`,
  role: 'user',
  content,
  timestamp: 1000,
});

const assistantWithDelegate = (callId: string, tasks: Array<{ agent: string; task: string }>) =>
  ({
    id: `a${callId}`,
    role: 'assistant' as const,
    content: '',
    timestamp: 2000,
    toolCalls: [{ id: callId, name: 'delegate', args: { tasks }, ts: 2000 }],
  }) satisfies Message;

const toolResult = (callId: string): Message => ({
  id: `t${callId}`,
  role: 'system',
  content: '[delegation report]',
  timestamp: 3000,
  toolCallId: callId,
});

describe('D1 — findInterruptedDelegations', () => {
  it('sonuçlanmış delegasyon uyarı üretmez', () => {
    const messages = [
      user(),
      assistantWithDelegate('c1', [{ agent: 'w', task: 'x' }]),
      toolResult('c1'),
    ];
    expect(findInterruptedDelegations(messages)).toEqual([]);
  });

  it('sonucu olmayan delegate çağrısını bulur', () => {
    const messages = [user(), assistantWithDelegate('c1', [{ agent: 'w1', task: 'auth yaz' }])];
    const found = findInterruptedDelegations(messages);
    expect(found).toHaveLength(1);
    expect(found[0].callId).toBe('c1');
    expect(found[0].tasks).toEqual(['w1: auth yaz']);
    expect(found[0].agentId).toBe('lead');
  });

  it('yeni kullanıcı turu kesilmiş çağrıyı arşivler (kalıcı uyarı olmaz)', () => {
    const messages = [
      user('ilk'),
      assistantWithDelegate('c1', [{ agent: 'w', task: 'x' }]),
      user('yeni soru'),
    ];
    expect(findInterruptedDelegations(messages)).toEqual([]);
  });

  it('son turda kesilen çağrı uyarı üretir (birden fazla tur olsa da)', () => {
    const messages = [
      user('ilk'),
      assistantWithDelegate('c0', [{ agent: 'w', task: 'eski' }]),
      toolResult('c0'),
      user('ikinci'),
      assistantWithDelegate('c1', [{ agent: 'w', task: 'yeni' }]),
    ];
    const found = findInterruptedDelegations(messages);
    expect(found.map((f) => f.callId)).toEqual(['c1']);
  });

  it('delegate dışı araç çağrıları yok sayılır', () => {
    const messages: Message[] = [
      user(),
      {
        id: 'a1',
        role: 'assistant',
        content: '',
        timestamp: 1,
        toolCalls: [{ id: 'r1', name: 'read_file', args: { path: 'a.ts' }, ts: 1 }],
      },
    ];
    expect(findInterruptedDelegations(messages)).toEqual([]);
  });

  it('bozuk tasks argümanında çökmez', () => {
    const messages: Message[] = [
      user(),
      {
        id: 'a1',
        role: 'assistant',
        content: '',
        timestamp: 1,
        toolCalls: [{ id: 'c1', name: 'delegate', args: { tasks: 'nope' }, ts: 1 }],
      },
    ];
    const found = findInterruptedDelegations(messages);
    expect(found).toHaveLength(1);
    expect(found[0].tasks).toEqual([]);
  });

  it('birden fazla kesilmiş çağrıyı döndürür', () => {
    const messages = [
      user('son'),
      assistantWithDelegate('c1', [{ agent: 'w', task: 'a' }]),
      assistantWithDelegate('c2', [{ agent: 'w', task: 'b' }]),
    ];
    expect(
      findInterruptedDelegations(messages)
        .map((f) => f.callId)
        .sort(),
    ).toEqual(['c1', 'c2']);
  });

  it('boş transkriptte boş dizi', () => {
    expect(findInterruptedDelegations([])).toEqual([]);
  });
});

describe('D1 — describeInterrupted', () => {
  it('ilk görevi ve ek görev sayısını yazar', () => {
    const line = describeInterrupted({
      callId: 'c1',
      agentId: 'lead',
      tasks: ['w1: a', 'w2: b'],
      ts: 0,
    });
    expect(line).toBe('w1: a (+1)');
  });

  it('görev yoksa çağrı kimliğinin kısasına düşer', () => {
    const line = describeInterrupted({
      callId: 'abcdef1234',
      agentId: 'lead',
      tasks: [],
      ts: 0,
    });
    expect(line).toBe('abcdef12');
  });
});
