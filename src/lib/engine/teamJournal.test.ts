import { describe, expect, it, vi } from 'vitest';
import type { AgentProfile } from '../../types';
import { executeDelegation, type TeamDeps } from './team';
import type { DelegationJournalEntry, DelegationJournalStore } from './delegationJournal';
import { createAgentRun, type AgentDeps, type AgentRunState } from './agent';
import type { AgentEvent, ToolCall } from './types';

const reader: AgentProfile = {
  id: 'reader',
  name: 'Reader',
  provider: 'anthropic',
  model: 'claude-opus-5-5',
  mode: 'ask',
};

const writer: AgentProfile = {
  id: 'writer',
  name: 'Writer',
  provider: 'openai',
  model: 'gpt-6',
  mode: 'build',
  write: true,
};

function memoryJournal(seed: DelegationJournalEntry[] = []): DelegationJournalStore & {
  saved: DelegationJournalEntry[];
  deleted: string[];
  current: Map<string, DelegationJournalEntry>;
} {
  const current = new Map(seed.map((e) => [e.callId, e] as const));
  const saved: DelegationJournalEntry[] = [];
  const deleted: string[] = [];
  return {
    current,
    saved,
    deleted,
    async load(callId) {
      const e = current.get(callId);
      return e ? (JSON.parse(JSON.stringify(e)) as DelegationJournalEntry) : null;
    },
    async save(entry) {
      current.set(entry.callId, JSON.parse(JSON.stringify(entry)) as DelegationJournalEntry);
      saved.push(JSON.parse(JSON.stringify(entry)) as DelegationJournalEntry);
    },
    async delete(callId) {
      current.delete(callId);
      deleted.push(callId);
    },
    async list(sessionId) {
      return [...current.values()].filter((e) => !sessionId || e.sessionId === sessionId);
    },
  };
}

const writerTask = { agent: 'writer', task: 'edit a.ts', files: ['src/a.ts'] };
const readerTask = { agent: 'reader', task: 'inspect b.ts' };

describe('D1 — kalıcı delegasyon günlüğü ile resume', () => {
  it('tamamlanan görev tekrar koşturulmaz; onay bekleyen worker resume ile sürer', async () => {
    const journal = memoryJournal([
      {
        callId: 'call-1',
        sessionId: 's1',
        leadState: '{"pending":[]}',
        tasks: [
          { agentId: 'reader', task: 'inspect b.ts' },
          { agentId: 'writer', task: 'edit a.ts', files: ['src/a.ts'] },
        ],
        outcomes: [
          {
            task: { agentId: 'reader', task: 'inspect b.ts' },
            ok: true,
            text: 'stored reader report',
            steps: 2,
          },
          null,
        ],
        workers: [
          null,
          { runId: 'w-run-1', runState: '{"pending":[]}', branch: 'macrocode/x/writer' },
        ],
        createdAt: 1,
        updatedAt: 1,
      },
    ]);
    const runWorker = vi.fn(async () => ({ text: 'fresh writer report', steps: 3 }));
    const deps: TeamDeps = {
      profiles: [reader, writer],
      runWorker,
      journal,
    };
    const report = await executeDelegation(
      deps,
      { tasks: [readerTask, writerTask] },
      [],
      undefined,
      {
        callId: 'call-1',
        sessionId: 's1',
      },
    );

    expect(runWorker).toHaveBeenCalledTimes(1);
    const req = (runWorker.mock.calls[0] as unknown as [Record<string, unknown>])[0] as {
      profile: AgentProfile;
      resume?: { runId: string; runState: string; branch?: string };
    };
    expect(req.profile.id).toBe('writer');
    expect(req.resume).toMatchObject({
      runId: 'w-run-1',
      runState: '{"pending":[]}',
      branch: 'macrocode/x/writer',
    });
    expect(report).toContain('stored reader report');
    expect(report).toContain('fresh writer report');
    // Tüm görevler tamamlanınca günlük temizlenir.
    expect(journal.deleted).toContain('call-1');
    expect(journal.current.has('call-1')).toBe(false);
  });

  it('yarıda kesilen yazma worker’ı güvenli onay durağı yoksa yeniden koşturulmaz', async () => {
    const journal = memoryJournal([
      {
        callId: 'call-w',
        sessionId: 's1',
        tasks: [{ agentId: 'writer', task: 'edit a.ts', files: ['src/a.ts'] }],
        outcomes: [null],
        workers: [{ runId: 'w-1' }],
        createdAt: 1,
        updatedAt: 1,
      },
    ]);
    const runWorker = vi.fn(async () => ({ text: 'should not run', steps: 1 }));
    const report = await executeDelegation(
      { profiles: [writer], runWorker, journal },
      { tasks: [writerTask] },
      [],
      undefined,
      { callId: 'call-w', sessionId: 's1' },
    );
    expect(runWorker).not.toHaveBeenCalled();
    expect(report).toContain('interrupted before completion');
    expect(report).toContain('write task was not re-run automatically');
    // Hata sonucu günlüğe yazıldı ve günlük kapandı.
    expect(journal.deleted).toContain('call-w');
  });

  it('yarıda kesilen salt-okunur worker güvenle baştan koşturulur (resume yok)', async () => {
    const journal = memoryJournal([
      {
        callId: 'call-r',
        sessionId: 's1',
        tasks: [{ agentId: 'reader', task: 'inspect b.ts' }],
        outcomes: [null],
        workers: [{ runId: 'r-1' }],
        createdAt: 1,
        updatedAt: 1,
      },
    ]);
    const runWorker = vi.fn(async () => ({ text: 'read report', steps: 1 }));
    const report = await executeDelegation(
      { profiles: [reader], runWorker, journal },
      { tasks: [readerTask] },
      [],
      undefined,
      { callId: 'call-r', sessionId: 's1' },
    );
    expect(runWorker).toHaveBeenCalledTimes(1);
    const req = (runWorker.mock.calls[0] as unknown as [{ resume?: unknown }])[0];
    expect(req.resume).toBeUndefined();
    expect(report).toContain('read report');
  });

  it('aynı callId farklı görevlerle gelirse eski günlük atılır', async () => {
    const journal = memoryJournal([
      {
        callId: 'call-x',
        sessionId: 's1',
        tasks: [{ agentId: 'reader', task: 'old task' }],
        outcomes: [
          { task: { agentId: 'reader', task: 'old task' }, ok: true, text: 'old report', steps: 1 },
        ],
        workers: [null],
        createdAt: 1,
        updatedAt: 1,
      },
    ]);
    const runWorker = vi.fn(async () => ({ text: 'new report', steps: 1 }));
    const report = await executeDelegation(
      { profiles: [reader], runWorker, journal },
      { tasks: [{ agent: 'reader', task: 'new task' }] },
      [],
      undefined,
      { callId: 'call-x', sessionId: 's1' },
    );
    expect(runWorker).toHaveBeenCalledTimes(1);
    expect(report).toContain('new report');
    expect(report).not.toContain('old report');
  });

  it('worker onState(runState) günlüğe yazılır; onState() temizler', async () => {
    const journal = memoryJournal();
    const runWorker = vi.fn(async (req) => {
      req.onState?.({ runId: 'w-9', branch: 'b' });
      req.onState?.({ runId: 'w-9', runState: '{"pending":[]}', branch: 'b' });
      req.onState?.({ runId: 'w-9', branch: 'b' });
      return { text: 'ok', steps: 1 };
    });
    await executeDelegation(
      { profiles: [writer], runWorker, journal },
      { tasks: [writerTask] },
      [],
      undefined,
      { callId: 'call-s', sessionId: 's1' },
    );
    expect(runWorker).toHaveBeenCalledTimes(1);
    // En az bir ara kayıt runState'li, son durum runState'siz olmalı.
    expect(journal.saved.some((e) => e.workers[0]?.runState === '{"pending":[]}')).toBe(true);
    expect(journal.saved.at(-1)?.workers[0]?.runState).toBeUndefined();
    expect(journal.deleted).toContain('call-s');
  });
});

describe('D1 — autoResume delegate çağrısı onay beklemeden sürer', () => {
  it('pending autoResume çağrısı step() içinde çalışır ve lead tamamlanır', async () => {
    const delegateCall: ToolCall = {
      id: 'delegate-1',
      name: 'delegate',
      args: { tasks: [readerTask] },
    };
    const events: AgentEvent[] = [];
    const journal = memoryJournal();
    const runWorker = vi.fn(async () => ({ text: 'worker output', steps: 2 }));
    const streamImpl = vi.fn(
      async ({ onChunk }: { onChunk: (c: { text: string; done: boolean }) => void }) => {
        onChunk({ text: 'lead final', done: false });
        onChunk({ text: '', done: true });
      },
    );
    const deps: AgentDeps = {
      provider: 'anthropic',
      apiKey: 'k',
      model: 'claude-opus-5-5',
      workspaceRoot: '/tmp',
      agentMode: 'build',
      sessionId: 's1',
      runId: 'lead-1',
      onEvent: (e) => events.push(e),
      streamImpl: streamImpl as never,
      team: { profiles: [reader], runWorker, journal },
    };
    const state: AgentRunState = {
      msgs: [
        { role: 'user', content: 'go' },
        {
          role: 'assistant',
          content: '',
          toolCalls: [delegateCall],
        },
      ],
      steps: 1,
      finalText: '',
      usage: null,
      agentMode: 'build',
      pending: [{ call: delegateCall, autoResume: true }],
    };
    const run = createAgentRun([], deps, state);
    const result = await run.step();
    expect(result.kind).toBe('done');
    expect(runWorker).toHaveBeenCalledTimes(1);
    expect(streamImpl).toHaveBeenCalledTimes(1);
    expect(events.some((e) => e.k === 'tool_result' && e.id === 'delegate-1' && e.ok)).toBe(true);
    // Günlük kaydı leadState taşır ve iş bitince silinir.
    expect(
      journal.saved.some(
        (e) => typeof e.leadState === 'string' && e.leadState.includes('autoResume'),
      ),
    ).toBe(true);
    expect(journal.deleted).toContain('delegate-1');
  });
});
