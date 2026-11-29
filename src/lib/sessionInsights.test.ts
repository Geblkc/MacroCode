import { describe, expect, it } from 'vitest';
import type { Message, ModelPrice } from '../types';
import {
  buildSessionInsights,
  collectChangedFiles,
  collectModelUsage,
  collectTasks,
} from './sessionInsights';

function msg(over: Partial<Message> = {}): Message {
  return {
    id: Math.random().toString(36).slice(2),
    role: 'assistant',
    content: '',
    timestamp: 1000,
    ...over,
  };
}

function toolCall(
  id: string,
  name: string,
  args: Record<string, unknown>,
  ts = 1000,
): NonNullable<Message['toolCalls']>[number] {
  return { id, name, args, ts };
}

describe('collectModelUsage', () => {
  it('mesaj tokenlarını modele göre toplar ve fiyatlıları maliyetlendirir', () => {
    const a = msg({
      model: 'model-a',
      provider: 'anthropic',
      tokens: { input: 1000, output: 500, cacheRead: 200 },
    });
    const a2 = msg({ model: 'model-a', tokens: { input: 2000, output: 1000 } });
    const b = msg({
      model: 'model-b',
      provider: 'openai',
      tokens: { input: 100, output: 50, reasoning: 10 },
    });
    const prices: Record<string, ModelPrice> = {
      'model-a': { input: 3, output: 15, cacheRead: 0.3 },
    };
    const { rows, totals } = collectModelUsage([a, a2, b], 'fallback', (id) => prices[id]);

    expect(rows.map((r) => r.model)).toEqual(['model-a', 'model-b']);
    const rowA = rows[0];
    expect(rowA.requests).toBe(2);
    expect(rowA.input).toBe(3000);
    expect(rowA.output).toBe(1500);
    expect(rowA.cacheRead).toBe(200);
    expect(rowA.total).toBe(4700);
    expect(rowA.priced).toBe(true);
    expect(rowA.cost).toBeCloseTo(0.03096, 6);

    const rowB = rows[1];
    expect(rowB.priced).toBe(false);
    expect(rowB.reasoning).toBe(10);
    expect(rowB.cost).toBe(0);

    expect(totals.messagesWithUsage).toBe(3);
    expect(totals.unpricedModels).toBe(1);
    expect(totals.cost).toBeCloseTo(0.03096, 6);
    expect(totals.tokens.total).toBe(4860);
  });

  it('model alanı yoksa oturum modelini kullanır', () => {
    const m = msg({ tokens: { input: 10, output: 5 } });
    const { rows } = collectModelUsage([m], 'fallback-model', () => undefined);
    expect(rows[0].model).toBe('fallback-model');
  });
});

describe('collectChangedFiles', () => {
  it('yazma araçlarını yola göre tekilleştirir ve sonucu duruma yansıtır', () => {
    const messages: Message[] = [
      msg({
        toolCalls: [toolCall('c1', 'write_file', { path: 'src/a.ts' }, 1000)],
      }),
      msg({ role: 'system', toolCallId: 'c1', toolName: 'write_file', content: 'ok' }),
      msg({
        toolCalls: [toolCall('c2', 'edit_file', { path: 'src/a.ts' }, 2000)],
      }),
      msg({
        role: 'system',
        toolCallId: 'c2',
        toolName: 'edit_file',
        content: 'fail',
        isError: true,
      }),
      msg({
        toolCalls: [toolCall('c3', 'propose_patch', { path: 'src/b.ts' }, 3000)],
      }),
      msg({ role: 'system', toolCallId: 'c3', toolName: 'propose_patch', content: 'ok' }),
      msg({ toolCalls: [toolCall('c4', 'read_file', { path: 'src/c.ts' }, 4000)] }),
    ];

    const files = collectChangedFiles(messages);
    expect(files).toHaveLength(2);
    expect(files[0]).toMatchObject({
      path: 'src/b.ts',
      tool: 'propose_patch',
      status: 'proposed',
      count: 1,
      ts: 3000,
    });
    expect(files[1]).toMatchObject({
      path: 'src/a.ts',
      tool: 'edit_file',
      status: 'err',
      count: 2,
      ts: 2000,
    });
  });

  it('sonucu gelmeyen çağrıyı pending bırakır', () => {
    const files = collectChangedFiles([
      msg({ toolCalls: [toolCall('c1', 'write_file', { path: 'a.ts' })] }),
    ]);
    expect(files[0].status).toBe('pending');
  });
});

describe('collectTasks', () => {
  it('todo çağrılarından ilerleme üretir', () => {
    const messages: Message[] = [
      msg({ toolCalls: [toolCall('c1', 'todo', { action: 'add', id: 't1', text: 'bir' })] }),
      msg({ toolCalls: [toolCall('c2', 'todo', { action: 'add', id: 't2', text: 'iki' })] }),
      msg({ toolCalls: [toolCall('c3', 'todo', { action: 'complete', id: 't1' })] }),
    ];
    const tasks = collectTasks(messages);
    expect(tasks.total).toBe(2);
    expect(tasks.done).toBe(1);
    expect(tasks.items.map((i) => i.done)).toEqual([true, false]);
  });
});

describe('buildSessionInsights', () => {
  it('tüm bölümleri tek çağrıda üretir', () => {
    const messages: Message[] = [
      msg({ model: 'm', tokens: { input: 10, output: 5 } }),
      msg({ toolCalls: [toolCall('c1', 'write_file', { path: 'x.ts' })] }),
    ];
    const out = buildSessionInsights(messages, 'm', () => ({ input: 1, output: 1 }));
    expect(out.models).toHaveLength(1);
    expect(out.files).toHaveLength(1);
    expect(out.tasks.total).toBe(0);
  });
});
