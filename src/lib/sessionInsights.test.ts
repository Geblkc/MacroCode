import { describe, expect, it } from 'vitest';
import type { Message, ModelPrice } from '../types';
import {
  buildSessionInsights,
  buildTurnSummaries,
  collectChangedFiles,
  collectDiffTotals,
  collectModelUsage,
  collectTasks,
  collectToolEvents,
  describeTarget,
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

describe('collectToolEvents', () => {
  it('okuma, yazma ve komutları sınıflandırır, sonucu duruma yansıtır', () => {
    const messages: Message[] = [
      msg({ toolCalls: [toolCall('r1', 'read_file', { path: 'src/a.ts' }, 1000)] }),
      msg({
        role: 'system',
        toolCallId: 'r1',
        toolName: 'read_file',
        content: 'ok',
        timestamp: 1200,
      }),
      msg({ toolCalls: [toolCall('w1', 'edit_file', { path: 'src/b.ts' }, 2000)] }),
      msg({
        role: 'system',
        toolCallId: 'w1',
        toolName: 'edit_file',
        content: 'fail',
        isError: true,
        timestamp: 2600,
      }),
      msg({ toolCalls: [toolCall('e1', 'exec', { cmd: 'npm', args: ['test'] }, 3000)] }),
      msg({ toolCalls: [toolCall('p1', 'propose_patch', { path: 'src/c.ts' }, 4000)] }),
      msg({ role: 'system', toolCallId: 'p1', toolName: 'propose_patch', content: 'ok' }),
      msg({ toolCalls: [toolCall('t1', 'todo', { action: 'add', id: 'x', text: 'y' }, 5000)] }),
    ];

    const events = collectToolEvents(messages);
    expect(events.map((e) => [e.id, e.lane, e.status])).toEqual([
      ['r1', 'read', 'ok'],
      ['w1', 'write', 'err'],
      ['e1', 'exec', 'pending'],
      ['p1', 'write', 'proposed'],
    ]);
    expect(events[0].ms).toBe(200);
    expect(events[1].ms).toBe(600);
    expect(events[2].ms).toBeUndefined();
    expect(events[2].name).toBe('npm test');
  });

  it('grep/glob hedefini desen ve kapsam olarak ayırır', () => {
    const [event] = collectToolEvents([
      msg({ toolCalls: [toolCall('g1', 'grep', { pattern: 'foo', path: 'src' }, 10)] }),
    ]);
    expect(event.name).toBe('foo');
    expect(event.dir).toBe('src');
  });

  it('propose_patch sonuç gelse de öneri kalır, hata olursa err olur', () => {
    const [ok] = collectToolEvents([
      msg({ toolCalls: [toolCall('p1', 'propose_patch', { path: 'a.ts' }, 10)] }),
      msg({ role: 'system', toolCallId: 'p1', toolName: 'propose_patch', content: 'ok' }),
    ]);
    expect(ok.status).toBe('proposed');
    const [err] = collectToolEvents([
      msg({ toolCalls: [toolCall('p2', 'propose_patch', { path: 'a.ts' }, 10)] }),
      msg({
        role: 'system',
        toolCallId: 'p2',
        toolName: 'propose_patch',
        content: 'fail',
        isError: true,
      }),
    ]);
    expect(err.status).toBe('err');
  });
});

describe('describeTarget', () => {
  it('posix ve windows yollarını ayırır', () => {
    expect(describeTarget('read_file', 'read', 'src/components/a.ts')).toEqual({
      name: 'a.ts',
      dir: 'src/components',
    });
    expect(describeTarget('write_file', 'write', 'src\\lib\\b.ts')).toEqual({
      name: 'b.ts',
      dir: 'src\\lib',
    });
    expect(describeTarget('read_file', 'read', './a.ts')).toEqual({ name: 'a.ts', dir: '' });
  });

  it('komutta hedefi bütün olarak bırakır', () => {
    expect(describeTarget('exec', 'exec', 'npm test · /tmp')).toEqual({
      name: 'npm test · /tmp',
      dir: '',
    });
  });
});

describe('buildTurnSummaries', () => {
  it('olayları kullanıcı turlarına böler ve sayaçları üretir', () => {
    const messages: Message[] = [
      msg({ role: 'user', content: 'bir', timestamp: 1000 }),
      msg({ toolCalls: [toolCall('r1', 'read_file', { path: 'a.ts' }, 1500)] }),
      msg({ toolCalls: [toolCall('w1', 'write_file', { path: 'b.ts' }, 2500)] }),
      msg({ role: 'user', content: 'iki', timestamp: 5000 }),
      msg({ toolCalls: [toolCall('e1', 'exec', { cmd: 'npm test' }, 5500)] }),
      msg({ role: 'system', toolCallId: 'e1', toolName: 'exec', content: 'ok', timestamp: 7000 }),
    ];
    const events = collectToolEvents(messages);
    const { turns, currentTurn } = buildTurnSummaries(messages, events);

    expect(turns).toHaveLength(2);
    expect(turns[0]).toMatchObject({ read: 1, write: 1, exec: 0, events: 2 });
    expect(turns[1]).toMatchObject({ read: 0, write: 0, exec: 1, events: 1 });
    expect(currentTurn?.id).toBe(messages[3].id);
    expect(events.map((e) => e.turnId)).toEqual([messages[0].id, messages[0].id, messages[3].id]);
  });

  it('kullanıcı mesajı yoksa tüm olayları tek turda toplar', () => {
    const messages: Message[] = [
      msg({ toolCalls: [toolCall('r1', 'read_file', { path: 'a.ts' }, 1500)] }),
    ];
    const { turns, currentTurn } = buildTurnSummaries(messages, collectToolEvents(messages));
    expect(turns).toHaveLength(1);
    expect(currentTurn?.id).toBe('session');
  });
});

describe('collectDiffTotals', () => {
  const patch = (path: string, adds: number, dels: number) =>
    [
      `--- ${path} (önizleme)`,
      `@@ -1,${dels} +1,${adds} @@`,
      ...Array.from({ length: dels }, (_, i) => `- eski ${i}`),
      ...Array.from({ length: adds }, (_, i) => `+ yeni ${i}`),
    ].join('\n');

  /** Araç sonucu satırı (uygulamada `role: 'system'` + `toolCallId`). */
  const result = (id: string, toolName: string, content: string) =>
    msg({ role: 'system', toolCallId: id, toolName, content });

  it('patch sonuçlarının eklenen/silinen satırlarını toplar', () => {
    const messages: Message[] = [
      result('c1', 'edit_file', patch('src/a.ts', 2, 1)),
      result('c2', 'propose_patch', patch('src/b.ts', 3, 0)),
    ];
    expect(collectDiffTotals(messages)).toEqual({ add: 5, del: 1, files: 2 });
  });

  it('aynı dosyaya iki düzenleme iki kez sayılır, dosya sayısı tekilleşir', () => {
    const messages: Message[] = [
      result('c1', 'edit_file', patch('src/a.ts', 1, 1)),
      result('c2', 'edit_file', patch('src/a.ts', 2, 0)),
    ];
    expect(collectDiffTotals(messages)).toEqual({ add: 3, del: 1, files: 1 });
  });

  it('patch dışı araçlar ve bozuk çıktı sayılmaz (uydurma yok)', () => {
    const messages: Message[] = [
      result('c1', 'write_file', patch('src/a.ts', 4, 4)),
      result('c2', 'edit_file', 'önizleme yok'),
      result('c3', 'exec', '[exit 0]'),
      result('c4', '', patch('src/c.ts', 1, 1)),
    ];
    expect(collectDiffTotals(messages)).toEqual({ add: 0, del: 0, files: 0 });
  });

  it('toolCallId olmayan asistan mesajlarını yok sayar', () => {
    const messages: Message[] = [
      msg({ toolCalls: [toolCall('c1', 'edit_file', { path: 'a.ts' })] }),
      msg({
        role: 'system',
        toolCallId: '',
        toolName: 'edit_file',
        content: patch('src/a.ts', 1, 0),
      }),
    ];
    expect(collectDiffTotals(messages)).toEqual({ add: 0, del: 0, files: 0 });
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
    expect(out.toolEvents).toHaveLength(1);
    expect(out.turns).toHaveLength(1);
    expect(out.currentTurn?.write).toBe(1);
  });
});
