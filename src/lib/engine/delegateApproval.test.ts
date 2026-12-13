import { describe, expect, it } from 'vitest';
import { createAgentRun, type AgentDeps } from './agent';
import type { AgentProfile } from '../../types';
import type { AgentEvent } from './types';
import type { TeamWorkerRequest } from './team';

/**
 * Orkestrasyon onay akışı: lead `delegate` ile iş böler → manual modda tur
 * onayda durur (kullanıcı görev listesini onay kartında görür) → onay
 * sonrası worker'lar koşar; reddedilirse hiçbiri başlamaz.
 */

const profiles: AgentProfile[] = [
  { id: 'w1', name: 'Worker', provider: 'openai', model: 'm1', mode: 'ask' },
  {
    id: 'checker',
    name: 'Checker',
    provider: 'openai',
    model: 'm2',
    mode: 'ask',
    role: 'verifier',
  },
];

/** 1. turda tek delegate çağrısı, sonraki turlarda boş kapanış üreten stream. */
function delegateStream(): AgentDeps['streamImpl'] {
  let turn = 0;
  return async ({ onChunk }) => {
    turn += 1;
    if (turn === 1) {
      onChunk({
        text: '',
        done: false,
        toolCalls: [
          {
            id: 'd1',
            name: 'delegate',
            args: {
              tasks: [
                { agent: 'w1', task: 'src/a.ts dosyasını incele ve özetle' },
                { agent: 'checker', task: 'özeti doğrula' },
              ],
            },
          },
        ],
      });
    }
    onChunk({ text: turn === 1 ? '' : 'iş tamamlandı', done: true });
  };
}

function makeRun(events: AgentEvent[], seen: TeamWorkerRequest[]) {
  return createAgentRun([{ role: 'user', content: 'görevi yap' }], {
    provider: 'openai',
    apiKey: 'k',
    model: 'lead-model',
    workspaceRoot: '/tmp',
    approvalMode: 'manual',
    agentMode: 'build',
    agentId: 'lead',
    sessionId: 's1',
    onEvent: (e) => events.push(e),
    streamImpl: delegateStream(),
    team: {
      profiles,
      runWorker: async (req) => {
        seen.push(req);
        return { text: `${req.profile.id} raporu`, steps: 2 };
      },
    },
  });
}

describe('delegate onay akışı (lead böler, kullanıcı onaylar)', () => {
  it('manual modda delegate onay bekler; onay sonrası workerlar koşar', async () => {
    const events: AgentEvent[] = [];
    const seen: TeamWorkerRequest[] = [];
    const run = makeRun(events, seen);

    const first = await run.step();
    expect(first.kind).toBe('needs-approval');
    if (first.kind === 'needs-approval') {
      expect(first.pending.map((c) => c.name)).toEqual(['delegate']);
    }
    expect(seen).toHaveLength(0); // Onaydan önce hiçbir worker başlamaz.

    const final = await run.resolve([{ id: 'd1', approved: true }]);
    expect(final.kind).toBe('done');
    expect(seen.map((r) => r.profile.id)).toEqual(['w1', 'checker']);

    const delegateResult = events.find(
      (e) => e.k === 'tool_result' && e.output?.includes('w1 raporu'),
    );
    expect(delegateResult).toBeTruthy();
    expect(delegateResult?.k === 'tool_result' && delegateResult.ok).toBe(true);
  });

  it('reddedilirse workerlar başlamaz, K2 mesajıyla devam edilir', async () => {
    const events: AgentEvent[] = [];
    const seen: TeamWorkerRequest[] = [];
    const run = makeRun(events, seen);

    const first = await run.step();
    expect(first.kind).toBe('needs-approval');

    await run.resolve([{ id: 'd1', approved: false }]);
    expect(seen).toHaveLength(0);
    const rejected = events.filter(
      (e) => e.k === 'tool_result' && e.output?.includes('kullanıcı reddetti'),
    );
    expect(rejected.length).toBeGreaterThan(0);
  });
});
