import { describe, expect, it, vi } from 'vitest';

// L5 — kademe reddinin denetim kaydına `denied` olarak düştüğünü doğrularız.
const { auditMock } = vi.hoisted(() => ({ auditMock: vi.fn(async (..._args: unknown[]) => true) }));
vi.mock('../db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../db')>();
  return { ...actual, appendAudit: (...args: unknown[]) => auditMock(...args) };
});

import { createAgentRun, type AgentDeps, type AgentRunState } from './agent';
import type { AgentEvent, CommandPolicy } from './types';

/** İlk turda tek tool çağrısı, sonraki turda düz metin dönen stream. */
function makeStream(toolCall: { id: string; name: string; args: Record<string, unknown> }) {
  let turn = 0;
  return async ({ onChunk }: { onChunk: (c: never) => void }) => {
    turn += 1;
    if (turn === 1) {
      onChunk({ text: '', done: false, toolCalls: [toolCall] } as never);
      onChunk({ text: '', done: true } as never);
    } else {
      onChunk({ text: 'bitti', done: false } as never);
      onChunk({ text: '', done: true } as never);
    }
  };
}

function baseDeps(over: Partial<AgentDeps>): AgentDeps {
  return {
    provider: 'openai',
    apiKey: 'k',
    model: 'm',
    workspaceRoot: '/tmp',
    onEvent: () => {},
    ...over,
  };
}

const execCall = { id: 'c1', name: 'exec', args: { cmd: 'ls' } };
const readOnlyExecCall = { id: 'c2', name: 'exec_readonly', args: { cmd: 'ls' } };

describe('kod kademesi — run döngüsü kapısı', () => {
  it('`off` kademesi: exec onay kartı bile doğurmaz, tool_result reddedilir', async () => {
    const events: AgentEvent[] = [];
    const run = createAgentRun(
      [{ role: 'user', content: 'ls at' }],
      baseDeps({
        commandPolicy: 'off',
        onEvent: (e) => events.push(e),
        streamImpl: makeStream(execCall) as never,
      }),
    );
    const r = await run.step();
    expect(r.kind).toBe('done');
    const result = events.find((e) => e.k === 'tool_result');
    expect(result && result.k === 'tool_result' && result.ok).toBe(false);
    expect(result && result.k === 'tool_result' && result.output).toContain(
      'code=command_policy_off',
    );
  });

  it('`readonly` kademesi: exec reddedilir, güvenli exec_readonly çalışır', async () => {
    const events: AgentEvent[] = [];
    const run = createAgentRun(
      [{ role: 'user', content: 'ls at' }],
      baseDeps({
        commandPolicy: 'readonly',
        onEvent: (e) => events.push(e),
        streamImpl: makeStream(execCall) as never,
      }),
    );
    const r = await run.step();
    expect(r.kind).toBe('done');
    const result = events.find((e) => e.k === 'tool_result');
    expect(result && result.k === 'tool_result' && result.output).toContain(
      'code=command_policy_readonly',
    );
  });

  it('varsayılan (`ask`) kademesi davranışı değiştirmez: exec onay bekler', async () => {
    const run = createAgentRun(
      [{ role: 'user', content: 'ls at' }],
      baseDeps({ streamImpl: makeStream(execCall) as never }),
    );
    const r = await run.step();
    expect(r.kind).toBe('needs-approval');
  });

  it('kademe reddi denetim kaydına denied olarak düşer', async () => {
    auditMock.mockClear();
    const run = createAgentRun(
      [{ role: 'user', content: 'ls at' }],
      baseDeps({
        commandPolicy: 'off',
        auditSessionId: 's1',
        streamImpl: makeStream(execCall) as never,
      }),
    );
    await run.step();
    const call = auditMock.mock.calls.find((c) => (c[0] as { tool?: string }).tool === 'exec');
    expect(call).toBeTruthy();
    expect((call?.[0] as { decision?: string }).decision).toBe('denied');
  });

  it('`auto-allowlist`: allowlist içi exec onaysız çalışır (runToolImpl çağrılır)', async () => {
    const runToolImpl = vi.fn(async () => 'ok');
    const run = createAgentRun(
      [{ role: 'user', content: 'ls at' }],
      baseDeps({
        commandPolicy: 'auto-allowlist',
        runToolImpl,
        streamImpl: makeStream(execCall) as never,
      }),
    );
    const r = await run.step();
    expect(r.kind).toBe('done');
    expect(runToolImpl).toHaveBeenCalledTimes(1);
  });

  it('`full-access` manual modda yazma aracı onay kartı beklemeden çalışır', async () => {
    const runToolImpl = vi.fn(async () => 'yazıldı');
    const writeCall = { id: 'w1', name: 'write_file', args: { path: 'a.ts', content: 'x' } };
    const run = createAgentRun(
      [{ role: 'user', content: 'dosya yaz' }],
      baseDeps({
        approvalMode: 'manual',
        commandPolicy: 'full-access',
        runToolImpl,
        streamImpl: makeStream(writeCall) as never,
      }),
    );
    const r = await run.step();
    expect(r.kind).toBe('done');
    expect(runToolImpl).toHaveBeenCalledTimes(1);
  });

  it('canlı okuyucu: kademe onay beklerken `off`a çekilirse exec ÇALIŞMAZ', async () => {
    let live: CommandPolicy = 'ask';
    const runToolImpl = vi.fn(async () => 'ok');
    const events: AgentEvent[] = [];
    const run = createAgentRun(
      [{ role: 'user', content: 'ls at' }],
      baseDeps({
        getCommandPolicy: () => live,
        runToolImpl,
        onEvent: (e) => events.push(e),
        streamImpl: makeStream(execCall) as never,
      }),
    );
    // 1. tur: onay bekleniyor.
    const first = await run.step();
    expect(first.kind).toBe('needs-approval');
    // Kullanıcı kademeyi kapatıyor ve sonra onaylıyor.
    live = 'off';
    const second = await run.resolve([{ id: 'c1', approved: true }]);
    expect(second.kind).toBe('done');
    // exec hiç çalıştırılmadı.
    expect(runToolImpl).not.toHaveBeenCalled();
    const result = events.filter((e) => e.k === 'tool_result').at(-1);
    expect(result && result.k === 'tool_result' && result.output).toContain(
      'code=command_policy_off',
    );
  });

  it('canlı okuyucu: onay beklerken kademe `readonly`e çekilirse yan etkili exec_readonly çalışmaz', async () => {
    let live: CommandPolicy = 'ask';
    const runToolImpl = vi.fn(async () => 'ok');
    const events: AgentEvent[] = [];
    // `npm test` güvenli inceleme DEĞİL ama allowlist içi → `ask`ta onay kartı.
    const sideEffect = { id: 'c4', name: 'exec_readonly', args: { cmd: 'npm', args: ['test'] } };
    const run = createAgentRun(
      [{ role: 'user', content: 'test et' }],
      baseDeps({
        getCommandPolicy: () => live,
        runToolImpl,
        onEvent: (e) => events.push(e),
        streamImpl: makeStream(sideEffect) as never,
      }),
    );
    const first = await run.step();
    expect(first.kind).toBe('needs-approval');
    // Kullanıcı kartı onaylamadan önce kademeyi salt-okunura çekiyor.
    live = 'readonly';
    const second = await run.resolve([{ id: 'c4', approved: true }]);
    expect(second.kind).toBe('done');
    expect(runToolImpl).not.toHaveBeenCalled();
    const result = events.filter((e) => e.k === 'tool_result').at(-1);
    expect(result && result.k === 'tool_result' && result.output).toContain(
      'code=command_policy_readonly',
    );
  });

  it('restore: `off` kademesinde kayıtlı exec onayı çalışmaz (kart kuyrukta kalır)', async () => {
    const state: AgentRunState = {
      msgs: [{ role: 'user', content: 'ls at' }],
      steps: 1,
      finalText: '',
      usage: null,
      agentMode: 'build',
      pending: [{ call: { id: 'c1', name: 'exec', args: { cmd: 'ls' } } }],
    };
    const runToolImpl = vi.fn(async () => 'ok');
    const events: AgentEvent[] = [];
    const run = createAgentRun(
      [],
      baseDeps({
        commandPolicy: 'off',
        runToolImpl,
        onEvent: (e) => events.push(e),
        streamImpl: async ({ onChunk }) => {
          onChunk({ text: 'bitti', done: false } as never);
          onChunk({ text: '', done: true } as never);
        },
      }),
      state,
    );
    const r = await run.resolve([{ id: 'c1', approved: true }]);
    expect(r.kind).toBe('done');
    // Kademe reddi onay anında YENİDEN doğrulanır: exec hiç çalışmaz.
    expect(runToolImpl).not.toHaveBeenCalled();
    const result = events.filter((e) => e.k === 'tool_result').at(-1);
    expect(result && result.k === 'tool_result' && result.output).toContain(
      'code=command_policy_off',
    );
  });

  it('restore: kademe `readonly`e çekilirse kayıtlı exec_readonly (guvenli) geçer, exec geçmez', async () => {
    const safeState: AgentRunState = {
      msgs: [{ role: 'user', content: 'ls at' }],
      steps: 1,
      finalText: '',
      usage: null,
      agentMode: 'build',
      pending: [{ call: { id: 'c2', name: 'exec_readonly', args: { cmd: 'ls' } } }],
    };
    const runToolImpl = vi.fn(async () => 'ok');
    const run = createAgentRun(
      [],
      baseDeps({
        commandPolicy: 'readonly',
        runToolImpl,
        streamImpl: async ({ onChunk }) => {
          onChunk({ text: 'bitti', done: false } as never);
          onChunk({ text: '', done: true } as never);
        },
      }),
      safeState,
    );
    const r = await run.resolve([{ id: 'c2', approved: true }]);
    expect(r.kind).toBe('done');
    // Güvenli inceleme `readonly`de serbesttir → araç çalıştırılır.
    expect(runToolImpl).toHaveBeenCalledTimes(1);
  });

  it('`off` kademesinde onay kartı doğmaz (doğrudan reddedilir)', async () => {
    const runToolImpl = vi.fn(async () => 'ok');
    const run = createAgentRun(
      [{ role: 'user', content: 'ls at' }],
      baseDeps({
        getCommandPolicy: () => 'off',
        runToolImpl,
        streamImpl: makeStream(execCall) as never,
      }),
    );
    const first = await run.step();
    expect(first.kind).toBe('done');
    expect(runToolImpl).not.toHaveBeenCalled();
  });

  it('kademe yalnız komut araçlarını etkiler: read_file `off`ta çalışır', async () => {
    const runToolImpl = vi.fn(async () => 'içerik');
    const run = createAgentRun(
      [{ role: 'user', content: 'oku' }],
      baseDeps({
        commandPolicy: 'off',
        runToolImpl,
        streamImpl: makeStream({ id: 'c3', name: 'read_file', args: { path: 'a.ts' } }) as never,
      }),
    );
    const r = await run.step();
    expect(r.kind).toBe('done');
    expect(runToolImpl).toHaveBeenCalledTimes(1);
  });

  it('exec_readonly güvenli inceleme `readonly` kademesinde onaysız geçer', async () => {
    const events: AgentEvent[] = [];
    const run = createAgentRun(
      [{ role: 'user', content: 'ls at' }],
      baseDeps({
        commandPolicy: 'readonly',
        onEvent: (e) => events.push(e),
        streamImpl: makeStream(readOnlyExecCall) as never,
      }),
    );
    const r = await run.step();
    expect(r.kind).toBe('done');
    const result = events.find((e) => e.k === 'tool_result');
    // Tauri yok → invoke hatası; ama kademe kapısından geçti (kod yok).
    expect(result && result.k === 'tool_result' && result.output).not.toContain('command_policy_');
  });
});
