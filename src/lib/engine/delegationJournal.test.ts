import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearJournalMemory,
  deleteJournalEntry,
  journalLeadPendingCall,
  listJournalEntries,
  loadJournalEntry,
  saveJournalEntry,
  type DelegationJournalEntry,
  type JournalDb,
} from './delegationJournal';

function fakeDb(): JournalDb & {
  rows: Map<string, { id: string; session_id: string; data: string; updated_at: number }>;
} {
  const rows = new Map<
    string,
    { id: string; session_id: string; data: string; updated_at: number }
  >();
  return {
    rows,
    async execute(query: string, bind?: unknown[]) {
      const q = query.trim().toUpperCase();
      if (q.startsWith('INSERT OR REPLACE')) {
        const [id, session_id, data, updated_at] = (bind ?? []) as [string, string, string, number];
        rows.set(id, { id, session_id, data, updated_at });
        return null;
      }
      if (q.startsWith('DELETE FROM')) {
        const id = String((bind ?? [])[0]);
        rows.delete(id);
        return null;
      }
      return null;
    },
    async select<T>(query: string, bind?: unknown[]): Promise<T> {
      const q = query.trim().toUpperCase();
      if (q.includes('WHERE ID =')) {
        const row = rows.get(String((bind ?? [])[0]));
        return (row ? [row] : []) as unknown as T;
      }
      if (q.includes('WHERE SESSION_ID =')) {
        const sid = String((bind ?? [])[0]);
        return [...rows.values()].filter((r) => r.session_id === sid) as unknown as T;
      }
      return [...rows.values()] as unknown as T;
    },
  };
}

function entry(over: Partial<DelegationJournalEntry> = {}): DelegationJournalEntry {
  return {
    callId: 'call-1',
    sessionId: 's1',
    tasks: [{ agentId: 'writer', task: 'edit', files: ['src/a.ts'] }],
    outcomes: [null],
    workers: [null],
    createdAt: 1,
    updatedAt: 1,
    ...over,
  };
}

describe('delegation journal — kalıcılık', () => {
  beforeEach(() => clearJournalMemory());

  it('save → load → list → delete turu', async () => {
    const db = fakeDb();
    const e = entry({
      leadState: '{"msgs":[]}',
      workers: [{ runId: 'w1', runState: '{"pending":[]}' }],
      outcomes: [
        {
          task: { agentId: 'writer', task: 'edit' },
          ok: true,
          text: 'done',
          steps: 2,
        },
      ],
    });
    await saveJournalEntry(e, db);
    expect(db.rows.size).toBe(1);

    clearJournalMemory();
    const loaded = await loadJournalEntry('call-1', db);
    expect(loaded?.sessionId).toBe('s1');
    expect(loaded?.leadState).toBe('{"msgs":[]}');
    expect(loaded?.workers[0]?.runState).toBe('{"pending":[]}');
    expect(loaded?.outcomes[0]?.text).toBe('done');

    const listed = await listJournalEntries('s1', db);
    expect(listed.map((x) => x.callId)).toEqual(['call-1']);
    expect(await listJournalEntries('baska', db)).toHaveLength(0);

    await deleteJournalEntry('call-1', db);
    expect(db.rows.size).toBe(0);
    expect(await loadJournalEntry('call-1', db)).toBeNull();
  });

  it('DB hata verirse kayıt bellek/yedekte kalır (akış durmaz)', async () => {
    const broken: JournalDb = {
      async execute() {
        throw new Error('database is locked');
      },
      async select<T>(): Promise<T> {
        throw new Error('database is locked');
      },
    };
    await saveJournalEntry(entry({ callId: 'locked' }), broken);
    const loaded = await loadJournalEntry('locked', broken);
    expect(loaded?.callId).toBe('locked');
    expect((await listJournalEntries('s1', broken)).map((x) => x.callId)).toContain('locked');
    await deleteJournalEntry('locked', broken);
    expect(await loadJournalEntry('locked', broken)).toBeNull();
  });

  it('süresi dolmuş (> 7 gün) kayıt listelemede elenir', async () => {
    const db = fakeDb();
    const old = entry({ callId: 'old', updatedAt: Date.now() - 8 * 24 * 60 * 60 * 1000 });
    await saveJournalEntry(old, db);
    // save updatedAt'i şimdiye çeker; eski zamanı doğrudan DB'ye yaz.
    db.rows.get('old')!.data = JSON.stringify(old);
    const listed = await listJournalEntries('s1', db);
    expect(listed.some((e) => e.callId === 'old')).toBe(false);
  });

  it('bozuk JSON satırı yok sayılır', async () => {
    const db = fakeDb();
    db.rows.set('bad', { id: 'bad', session_id: 's1', data: '{bozuk', updated_at: Date.now() });
    expect(await loadJournalEntry('bad', db)).toBeNull();
    expect(await listJournalEntries('s1', db)).toEqual([]);
  });
});

describe('journalLeadPendingCall', () => {
  it('autoResume pending delegate çağrısının id’sini döner', () => {
    const state = JSON.stringify({
      pending: [
        { call: { id: 'normal', name: 'exec' } },
        { call: { id: 'delegate-1', name: 'delegate' }, autoResume: true },
      ],
    });
    expect(journalLeadPendingCall(state)).toBe('delegate-1');
  });

  it('autoResume yoksa veya state bozuksa null', () => {
    expect(journalLeadPendingCall(undefined)).toBeNull();
    expect(journalLeadPendingCall('{bozuk')).toBeNull();
    expect(journalLeadPendingCall(JSON.stringify({ pending: [{ call: { id: 'x' } }] }))).toBeNull();
  });
});
