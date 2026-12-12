import { describe, expect, it } from 'vitest';
import {
  clearApprovalsMemory,
  listApprovals,
  queueApproval,
  restoreApprovals,
  takeApproval,
  type ApprovalsDb,
} from './approvals';

function fakeDb(): ApprovalsDb & {
  rows: Map<
    string,
    {
      id: string;
      session_id: string;
      call_data: string;
      run_state: string | null;
      created_at: number;
      agent_id: string | null;
      run_id: string | null;
    }
  >;
} {
  const rows = new Map<
    string,
    {
      id: string;
      session_id: string;
      call_data: string;
      run_state: string | null;
      created_at: number;
      agent_id: string | null;
      run_id: string | null;
    }
  >();
  return {
    rows,
    async execute(query: string, bind?: unknown[]) {
      const q = query.trim().toUpperCase();
      if (q.startsWith('CREATE TABLE')) return null;
      if (q.startsWith('INSERT OR REPLACE')) {
        const [id, session_id, call_data, run_state, created_at, agent_id, run_id] = (bind ??
          []) as [string, string, string, string | null, number, string | null, string | null];
        rows.set(id, { id, session_id, call_data, run_state, created_at, agent_id, run_id });
        return null;
      }
      if (q.startsWith('DELETE FROM')) {
        if (bind && bind.length === 1) {
          const id = String(bind[0]);
          rows.delete(id);
        }
        return null;
      }
      return null;
    },
    async select<T>(query: string, bind?: unknown[]): Promise<T> {
      const q = query.trim().toUpperCase();
      if (q.includes('WHERE ID =')) {
        const id = String((bind ?? [])[0]);
        const r = rows.get(id);
        return (r ? [r] : []) as unknown as T;
      }
      if (q.includes('WHERE SESSION_ID =')) {
        const sid = String((bind ?? [])[0]);
        return [...rows.values()].filter((r) => r.session_id === sid) as unknown as T;
      }
      return [...rows.values()] as unknown as T;
    },
  };
}

describe('Faz 1 G3 — approvals kuyruk + kalıcılık', () => {
  it('kuyruk → list → take tek kullanımlık', async () => {
    clearApprovalsMemory();
    const db = fakeDb();
    await queueApproval(
      {
        id: 'c1',
        sessionId: 's1',
        call: { id: 'c1', name: 'exec', args: { cmd: 'ls' } },
        createdAt: 1,
      },
      db,
    );
    const listed = await listApprovals('s1', db);
    expect(listed.map((p) => p.id)).toContain('c1');
    const taken = await takeApproval('c1', db);
    expect(taken?.call.name).toBe('exec');
    expect(await takeApproval('c1', db)).toBeUndefined();
    expect(await listApprovals('s1', db)).toHaveLength(0);
  });

  it('restoreApprovals belleğe geri yükler', async () => {
    clearApprovalsMemory();
    const db = fakeDb();
    await queueApproval(
      { id: 'c2', sessionId: 's9', call: { id: 'c2', name: 'exec', args: {} }, createdAt: 2 },
      db,
    );
    clearApprovalsMemory();
    const restored = await restoreApprovals(db);
    expect(restored.map((p) => p.id)).toContain('c2');
  });

  it('DB kilitliyse onay akışı durmaz; bellek yedeği korunur', async () => {
    clearApprovalsMemory();
    const lockedDb: ApprovalsDb = {
      async execute() {
        throw new Error('error returned from database: (code: 5) database is locked');
      },
      async select<T>(): Promise<T> {
        throw new Error('error returned from database: (code: 5) database is locked');
      },
    };

    await expect(
      queueApproval(
        {
          id: 'locked',
          sessionId: 's1',
          call: { id: 'locked', name: 'exec', args: {} },
          createdAt: 3,
        },
        lockedDb,
      ),
    ).resolves.toBeUndefined();

    // Kuyruk DB'ye yazılamasa da agent'ın onay akışı devam edebilmeli.
    const listed = await listApprovals('s1', lockedDb);
    expect(listed.map((p) => p.id)).toContain('locked');
  });
});

// ── B2: onay kuyruğunda ajan/run etiketi ─────────────────────────────────────

describe('B2 — pending_approvals agent_id/run_id', () => {
  it('agentId + runId yazılır ve geri okunur', async () => {
    clearApprovalsMemory();
    const db = fakeDb();
    await queueApproval(
      {
        id: 'c9',
        sessionId: 's1',
        call: { id: 'c9', name: 'exec', args: { cmd: 'ls' } },
        createdAt: 5,
        agentId: 'reviewer',
        runId: 'run-7',
      },
      db,
    );
    expect(db.rows.get('c9')!.agent_id).toBe('reviewer');
    expect(db.rows.get('c9')!.run_id).toBe('run-7');

    clearApprovalsMemory();
    const listed = await listApprovals('s1', db);
    expect(listed[0].agentId).toBe('reviewer');
    expect(listed[0].runId).toBe('run-7');
  });

  it('agentId yoksa `lead` yazılır (kolon boş kalmaz)', async () => {
    clearApprovalsMemory();
    const db = fakeDb();
    await queueApproval(
      { id: 'c10', sessionId: 's1', call: { id: 'c10', name: 'exec', args: {} }, createdAt: 6 },
      db,
    );
    expect(db.rows.get('c10')!.agent_id).toBe('lead');
    expect(db.rows.get('c10')!.run_id).toBeNull();
  });

  it('eski satırda agent_id/run_id NULL ise alanlar taşınmaz', async () => {
    clearApprovalsMemory();
    const db = fakeDb();
    db.rows.set('old', {
      id: 'old',
      session_id: 's1',
      call_data: JSON.stringify({ id: 'old', name: 'exec', args: {} }),
      run_state: null,
      created_at: 1,
      agent_id: null,
      run_id: null,
    });
    const listed = await listApprovals('s1', db);
    const row = listed.find((p) => p.id === 'old')!;
    expect(row.agentId).toBeUndefined();
    expect(row.runId).toBeUndefined();
    expect('agentId' in row).toBe(false);
  });

  it('restore sonrası etiket korunur (uygulama yeniden başlatma senaryosu)', async () => {
    clearApprovalsMemory();
    const db = fakeDb();
    await queueApproval(
      {
        id: 'c11',
        sessionId: 's2',
        call: { id: 'c11', name: 'write_file', args: { path: 'a.ts' } },
        createdAt: 7,
        agentId: 'writer',
        runId: 'run-9',
      },
      db,
    );
    clearApprovalsMemory();
    const restored = await restoreApprovals(db);
    const row = restored.find((p) => p.id === 'c11')!;
    expect(row.agentId).toBe('writer');
    expect(row.runId).toBe('run-9');
  });
});
