import { describe, expect, it } from 'vitest';
import { createAgentRun, type AgentDeps } from './agent';
import type { AgentProfile } from '../../types';
import type { AgentEvent } from './types';
import type { TeamMergeOutcome } from './team';

/**
 * A3 onay akışı: `merge_worker` her modda kullanıcı onayına düşer. Onaydan
 * sonra araç `executeTool` üzerinden çalışmalı — `defaultRunTool`'a giderse
 * "bilinmeyen araç: merge_worker" hatası veriyordu (worktree birleştirme
 * tamamen işlevsizdi).
 */

const profiles: AgentProfile[] = [
  { id: 'w1', name: 'Worker', provider: 'openai', model: 'm1', mode: 'build', write: true },
];

// Takım dalı biçimi: `macrocode/<run8>/<agentId>` (bkz. teamWorktree.ts).
const BRANCH = 'macrocode/run00001/w1';

/** 1. turda tek merge_worker çağrısı, sonraki turda kapanış üreten stream. */
function mergeStream(): AgentDeps['streamImpl'] {
  let turn = 0;
  return async ({ onChunk }) => {
    turn += 1;
    if (turn === 1) {
      onChunk({
        text: '',
        done: false,
        toolCalls: [{ id: 'm1', name: 'merge_worker', args: { branch: BRANCH } }],
      });
    }
    onChunk({ text: turn === 1 ? '' : 'birleştirme tamam', done: true });
  };
}

function makeRun(
  events: AgentEvent[],
  opts: {
    merged: TeamMergeOutcome;
    onMerge?: (branch: string) => void;
  },
) {
  return createAgentRun([{ role: 'user', content: 'işi birleştir' }], {
    provider: 'openai',
    apiKey: 'k',
    model: 'lead-model',
    workspaceRoot: '/tmp',
    approvalMode: 'manual',
    agentMode: 'build',
    agentId: 'lead',
    sessionId: 's1',
    onEvent: (e) => events.push(e),
    streamImpl: mergeStream(),
    team: {
      profiles,
      isolation: 'worktree',
      runWorker: async () => ({ text: 'worker raporu', steps: 1 }),
      mergeWorker: async (branch) => {
        opts.onMerge?.(branch);
        return opts.merged;
      },
    },
  });
}

describe('merge_worker onay akışı (worktree birleştirme)', () => {
  it('manual modda onay bekler; onay sonrası dal birleştirilir', async () => {
    const events: AgentEvent[] = [];
    const merged: string[] = [];
    const run = makeRun(events, {
      merged: { status: 'merged', fileCount: 2, insertions: 5, deletions: 1 },
      onMerge: (branch) => merged.push(branch),
    });

    const first = await run.step();
    expect(first.kind).toBe('needs-approval');
    if (first.kind === 'needs-approval') {
      expect(first.pending.map((c) => c.name)).toEqual(['merge_worker']);
    }
    // Onaydan önce hiçbir birleştirme yapılmaz.
    expect(merged).toHaveLength(0);

    const final = await run.resolve([{ id: 'm1', approved: true }]);
    expect(final.kind).toBe('done');
    expect(merged).toEqual([BRANCH]);

    const toolResult = events.find(
      (e) => e.k === 'tool_result' && e.output?.includes('merged branch'),
    );
    expect(toolResult).toBeTruthy();
    expect(toolResult?.k === 'tool_result' && toolResult.ok).toBe(true);
    // Regresyon: onaydan sonra "bilinmeyen araç" hatası verilmemeli.
    const unknown = events.find(
      (e) => e.k === 'tool_result' && e.output?.includes('bilinmeyen araç'),
    );
    expect(unknown).toBeUndefined();
  });

  it('reddedilirse dal birleştirilmez, K2 mesajıyla devam edilir', async () => {
    const events: AgentEvent[] = [];
    const merged: string[] = [];
    const run = makeRun(events, {
      merged: { status: 'merged' },
      onMerge: (branch) => merged.push(branch),
    });

    const first = await run.step();
    expect(first.kind).toBe('needs-approval');

    const final = await run.resolve([{ id: 'm1', approved: false }]);
    expect(final.kind).toBe('done');
    expect(merged).toHaveLength(0);
    const rejected = events.filter(
      (e) => e.k === 'tool_result' && e.output?.includes('kullanıcı reddetti'),
    );
    expect(rejected.length).toBeGreaterThan(0);
  });
});
