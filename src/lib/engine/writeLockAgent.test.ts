import { beforeEach, describe, expect, it } from 'vitest';
import { createAgentRun, needsWriteLock, writeScopeForTool, type AgentDeps } from './agent';
import type { AgentEvent } from './types';
import { getWriteLockStatuses, resetWriteLocks } from './writeLock';

/** İlk turda tek bir araç koşturan sahte stream (sonraki turlar boş). */
function writeStream(name: string, path = 'a.ts'): AgentDeps['streamImpl'] {
  let turn = 0;
  return async ({ onChunk }) => {
    turn += 1;
    if (turn === 1) {
      onChunk({
        text: '',
        done: false,
        // `path` zorunlu (policy yol kapısı) — araç enjeksiyonlu koşulur.
        toolCalls: [{ id: 'c1', name, args: { path } }],
      });
    }
    onChunk({ text: '', done: true });
  };
}

/**
 * Faz 2 — çalışma alanı yazma kilidinin agent döngüsüne bağlanması.
 *
 * Aynı oturumda (aynı kökte) paralel koşan koordinatör + worker'lar yazma
 * araçlarında sıraya girer. Test, gerçek dosya sistemine dokunmayan
 * `runToolImpl` ile kilitte kilitlenme/bozulma olmadığını doğrular.
 */
describe('Faz 2 — agent döngüsü yazma kilidi', () => {
  beforeEach(() => {
    resetWriteLocks();
  });

  it('kilit kapısı yalnızca değiştiren araçları işaretler', () => {
    expect(needsWriteLock('write_file')).toBe(true);
    expect(needsWriteLock('edit_file')).toBe(true);
    expect(needsWriteLock('propose_patch')).toBe(true);
    expect(needsWriteLock('create_snapshot')).toBe(true);
    expect(needsWriteLock('exec')).toBe(true);
    expect(needsWriteLock('read_file')).toBe(false);
    expect(needsWriteLock('grep')).toBe(false);
    expect(needsWriteLock('todo')).toBe(false);
    expect(needsWriteLock('plan')).toBe(false);
    expect(needsWriteLock('unknown')).toBe(false);
  });

  it('yazma aracı kilit alır ve bırakır (kilit çalışırken koşulmaz)', async () => {
    let lockHeldDuringTool: boolean | null = null;
    const run = createAgentRun([{ role: 'user', content: 'yaz' }], {
      provider: 'openai',
      apiKey: 'k',
      model: 'm',
      workspaceRoot: '/p/faz2',
      approvalMode: 'auto-edit',
      agentId: 'lead',
      agentName: 'Lead',
      sessionId: 's1',
      onEvent: () => {},
      streamImpl: writeStream('write_file'),
      runToolImpl: async () => {
        lockHeldDuringTool = getWriteLockStatuses().some(
          (s) => s.scope === '/p/faz2/a.ts' && s.owner?.agentId === 'lead',
        );
        return 'yazıldı';
      },
    });
    await run.step();
    expect(lockHeldDuringTool).toBe(true);
    expect(getWriteLockStatuses()).toEqual([]);
  });

  it('iki ajan aynı kökte yazmaya çalışırsa sırayla koşar', async () => {
    const order: string[] = [];
    const makeRun = (agentId: string) =>
      createAgentRun([{ role: 'user', content: 'yaz' }], {
        provider: 'openai',
        apiKey: 'k',
        model: 'm',
        workspaceRoot: '/p/faz2',
        approvalMode: 'auto-edit',
        agentId,
        sessionId: agentId === 'lead' ? 's1' : 's2',
        onEvent: () => {},
        streamImpl: writeStream('write_file'),
        runToolImpl: async () => {
          order.push(`${agentId}:start`);
          await new Promise((r) => setTimeout(r, 20));
          order.push(`${agentId}:end`);
          return 'ok';
        },
      });

    const a = makeRun('lead');
    const b = makeRun('worker');
    await Promise.all([a.step(), b.step()]);
    // Sırayla: birinin yazması bitmeden diğeri başlamaz.
    expect(order).toEqual(['lead:start', 'lead:end', 'worker:start', 'worker:end']);
    expect(getWriteLockStatuses()).toEqual([]);
  });

  it('kapsam seçimi: dosya araçları dosya, exec/snapshot kök kapsamı alır', () => {
    expect(writeScopeForTool('/p', 'write_file', { path: 'src/a.ts' })).toBe('/p/src/a.ts');
    expect(writeScopeForTool('/p', 'edit_file', { path: 'src/a.ts' })).toBe('/p/src/a.ts');
    expect(writeScopeForTool('/p', 'propose_patch', { path: 'src/a.ts' })).toBe('/p/src/a.ts');
    expect(writeScopeForTool('/p', 'exec', { command: 'x' })).toBe('/p');
    expect(writeScopeForTool('/p', 'create_snapshot', {})).toBe('/p');
    // Yol yoksa güvenli tarafa (kök) düşülür.
    expect(writeScopeForTool('/p', 'write_file', {})).toBe('/p');
  });

  it('farklı dosyalara yazan iki ajan paralel koşar', async () => {
    const order: string[] = [];
    const makeRun = (agentId: string, path: string) =>
      createAgentRun([{ role: 'user', content: 'yaz' }], {
        provider: 'openai',
        apiKey: 'k',
        model: 'm',
        workspaceRoot: '/p/faz2',
        approvalMode: 'auto-edit',
        agentId,
        sessionId: agentId,
        onEvent: () => {},
        streamImpl: writeStream('write_file', path),
        runToolImpl: async () => {
          order.push(`${agentId}:start`);
          await new Promise((r) => setTimeout(r, 20));
          order.push(`${agentId}:end`);
          return 'ok';
        },
      });

    await Promise.all([makeRun('lead', 'a.ts').step(), makeRun('worker', 'b.ts').step()]);
    // Paralel: worker, lead bitmeden başlar.
    expect(order).toEqual(['lead:start', 'worker:start', 'lead:end', 'worker:end']);
    expect(getWriteLockStatuses()).toEqual([]);
  });

  it('okuma aracı kilit bekletmez', async () => {
    let lockVisible = true;
    const events: AgentEvent[] = [];
    const run = createAgentRun([{ role: 'user', content: 'oku' }], {
      provider: 'openai',
      apiKey: 'k',
      model: 'm',
      workspaceRoot: '/p/faz2',
      approvalMode: 'manual',
      onEvent: (e) => events.push(e),
      streamImpl: writeStream('read_file'),
      runToolImpl: async () => {
        lockVisible = getWriteLockStatuses().length > 0;
        return 'okundu';
      },
    });
    await run.step();
    expect(lockVisible).toBe(false);
    expect(events.filter((e) => e.k === 'tool_result')).toHaveLength(1);
  });
});
