import { describe, expect, it } from 'vitest';
import {
  appendAudit,
  appendUsageEvent,
  createSessionPersister,
  loadSessionBodyFromDb,
  loadSessionsFromDb,
  parseSession,
  pruneOldRecords,
  readAuditLog,
  readUsageEvents,
  resetRetentionSweep,
  RETENTION_DAYS,
  saveSessionsToDb,
  sweepRetentionOnce,
  type SqlDatabase,
} from './db';
import type { Session, UsageEvent } from '../types';
import { isSessionStub, makeSessionStub, sessionMessageCountOf } from './sessionArchive';

function fakeDb(): SqlDatabase & { rows: Array<Record<string, unknown>> } {
  const rows: Array<Record<string, unknown>> = [];
  return {
    rows,
    async execute(query: string, bind?: unknown[]) {
      const q = query.trim().toUpperCase();
      if (q.startsWith('CREATE TABLE') || q.startsWith('ALTER TABLE')) return null;
      if (q.startsWith('INSERT INTO AUDIT_LOG')) {
        const [id, ts, session_id, tool, args_preview, decision, result] = (bind ?? []) as [
          string,
          number,
          string,
          string,
          string,
          string,
          string,
        ];
        rows.push({ id, ts, session_id, tool, args_preview, decision, result });
        return null;
      }
      return null;
    },
    async select<T>(): Promise<T> {
      return [...rows].sort((a, b) => Number(b.ts) - Number(a.ts)) as unknown as T;
    },
  };
}

/** C4 — usage_events satırlarını tutan sahte DB (INSERT kolon sırası gerçek SQL ile aynı). */
function fakeUsageDb(): SqlDatabase & { rows: Array<Record<string, unknown>> } {
  const rows: Array<Record<string, unknown>> = [];
  return {
    rows,
    async execute(query: string, bind?: unknown[]) {
      const q = query.trim().toUpperCase();
      if (q.startsWith('CREATE TABLE') || q.startsWith('ALTER TABLE')) return null;
      if (q.startsWith('INSERT INTO USAGE_EVENTS')) {
        const v = bind ?? [];
        rows.push({
          id: v[0],
          ts: v[1],
          session_id: v[2],
          provider: v[3],
          model: v[4],
          project: v[5],
          input_tokens: v[6],
          output_tokens: v[7],
          reasoning_tokens: v[8],
          cache_read_tokens: v[9],
          cache_write_tokens: v[10],
          latency_ms: v[11],
          ttft_ms: v[12],
          status: v[13],
          cost_usd: v[14],
          estimated: v[15],
          tool_name: v[16],
          tool_ms: v[17],
          agent_id: v[18],
        });
        return null;
      }
      return null;
    },
    async select<T>(): Promise<T> {
      return rows as unknown as T;
    },
  };
}

describe('Faz 6 — audit_log', () => {
  it('yaz → oku roundtrip, decision korunur', async () => {
    const db = fakeDb();
    expect(
      await appendAudit(
        {
          sessionId: 's1',
          tool: 'exec',
          argsPreview: '{"cmd":"ls"}',
          decision: 'approved',
          result: 'ok',
        },
        db,
      ),
    ).toBe(true);
    const rows = await readAuditLog('s1', 20, db);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ sessionId: 's1', tool: 'exec', decision: 'approved' });
  });

  it('L6/L7: audit argsPreview/result yazılmadan önce redakte edilir', async () => {
    const db = fakeDb();
    await appendAudit(
      {
        sessionId: 's2',
        tool: 'mcp:server:call',
        argsPreview: '{"apiKey":"sk-abcdefghijklmnop","q":"normal"}',
        decision: 'approved',
        result: 'ok Bearer abcdefghijklmnopqrst',
      },
      db,
    );
    const rows = await readAuditLog('s2', 20, db);
    expect(rows[0].argsPreview).not.toContain('sk-abcdefghijklmnop');
    expect(rows[0].argsPreview).toContain('«redakte»');
    expect(rows[0].argsPreview).toContain('normal');
    expect(rows[0].result).not.toContain('abcdefghijklmnopqrst');
    expect(rows[0].result).toContain('«redakte»');
  });

  it('DB yoksa sessizce boş döner', async () => {
    await expect(readAuditLog('s1', 20, undefined)).resolves.toEqual([]);
  });

  it('session snapshot transaction komutlarını plugin havuzuna dağıtmaz', async () => {
    const queries: string[] = [];
    const db: SqlDatabase = {
      async execute(query: string) {
        queries.push(query);
        return null;
      },
      async select<T>() {
        return [] as unknown as T;
      },
    };
    const session: Session = {
      id: 's1',
      name: 'Test',
      createdAt: 1,
      updatedAt: 1,
      messages: [],
      provider: 'anthropic',
      model: 'claude-test',
      systemPrompt: '',
    };

    await expect(saveSessionsToDb([session], 's1', db)).resolves.toBe(true);
    expect(queries.some((query) => /^(BEGIN|COMMIT|ROLLBACK)\b/i.test(query.trim()))).toBe(false);
  });
});

// ── Bölüm 9: DB'den yüklenen oturumlarda agentMode doğrulaması ───────────────

describe('Bölüm 9 — parseSession agentMode normalizasyonu', () => {
  function raw(over: Record<string, unknown>): string {
    return JSON.stringify({
      id: 's1',
      name: 'Test',
      createdAt: 1,
      updatedAt: 1,
      messages: [],
      provider: 'anthropic',
      model: 'claude-test',
      systemPrompt: '',
      ...over,
    });
  }

  it('geçerli modlar aynen korunur', () => {
    for (const mode of ['build', 'plan', 'ask'] as const) {
      expect(parseSession(raw({ agentMode: mode }))?.agentMode).toBe(mode);
    }
  });

  it('bozuk biçim kırpılıp küçültülerek kurtarılır', () => {
    expect(parseSession(raw({ agentMode: 'PLAN' }))?.agentMode).toBe('plan');
    expect(parseSession(raw({ agentMode: ' plan ' }))?.agentMode).toBe('plan');
    expect(parseSession(raw({ agentMode: 'Ask' }))?.agentMode).toBe('ask');
    expect(parseSession(raw({ agentMode: 'BUILD' }))?.agentMode).toBe('build');
  });

  it('tanınmayan değer güvenli tarafa (plan) çekilir — build değil', () => {
    // Eskiden bilinmeyen mod build davranışına düşüp tam araç setini açıyordu.
    expect(parseSession(raw({ agentMode: 'turbo' }))?.agentMode).toBe('plan');
    expect(parseSession(raw({ agentMode: 42 }))?.agentMode).toBe('plan');
    expect(parseSession(raw({ agentMode: {} }))?.agentMode).toBe('plan');
    expect(parseSession(raw({ agentMode: null }))?.agentMode).toBe('plan');
  });

  it('alan hiç yoksa dokunulmaz (oturum varsayılanı build)', () => {
    const s = parseSession(raw({}));
    expect(s).not.toBeNull();
    expect(s?.agentMode).toBeUndefined();
  });

  it('bozuk JSON / eksik zorunlu alan null döner', () => {
    expect(parseSession('{bozuk')).toBeNull();
    expect(parseSession(JSON.stringify({ id: 's1' }))).toBeNull();
  });
});

// ── Workspace kapsamı: DB'den yüklenen oturumlarda normalize ─────────────────

describe('Workspace kapsamı — parseSession normalizasyonu', () => {
  function raw(over: Record<string, unknown>): string {
    return JSON.stringify({
      id: 's1',
      name: 'Test',
      createdAt: 1,
      updatedAt: 1,
      messages: [],
      provider: 'anthropic',
      model: 'claude-test',
      systemPrompt: '',
      ...over,
    });
  }

  it('kanonik kapsam aynen korunur', () => {
    expect(parseSession(raw({ workspace: '/home/user/proje' }))?.workspace).toBe(
      '/home/user/proje',
    );
  });

  it('ayraç/ters eğik çizgi farkı normalize edilir (tek kapsam)', () => {
    expect(parseSession(raw({ workspace: '/home/user/proje/' }))?.workspace).toBe(
      '/home/user/proje',
    );
    expect(parseSession(raw({ workspace: '/home/user/proje///' }))?.workspace).toBe(
      '/home/user/proje',
    );
    expect(parseSession(raw({ workspace: 'C:\\Users\\k\\proje' }))?.workspace).toBe(
      'C:/Users/k/proje',
    );
    expect(parseSession(raw({ workspace: '  /home/user/proje  ' }))?.workspace).toBe(
      '/home/user/proje',
    );
  });

  it('boş/bozuk kapsam alanı SİLİNİR (oturum klasörsüz kovaya düşer)', () => {
    // Değer uydurulmaz: bozuk kayıt sessizce bir klasöre kilitlenmemeli.
    for (const bad of ['', '   ', '/', 42, null, {}, []]) {
      expect(parseSession(raw({ workspace: bad }))?.workspace).toBeUndefined();
    }
  });

  it('alan hiç yoksa eklenmez (eski kayıt genel kovada kalır)', () => {
    const s = parseSession(raw({}));
    expect(s).not.toBeNull();
    expect(s?.workspace).toBeUndefined();
    expect(s && 'workspace' in s).toBe(false);
  });
});

// ── Adım 10: kalıcılık değişmezleri — kapsam filtresi sızma testi ───────────
//
// Risk 1 (WORKSPACE-SCOPE-PLAN.md): oturum snapshot'ı **tam** yazımdır; Snapshot
// `sessions` tablosundaki, listede olmayan satırları siler
// (`DELETE FROM sessions WHERE id != '__meta__' AND id != …`). Bu yüzden kapsam
// filtrelenmiş bir liste (`filterByScope`) kalıcılığa verilirse diğer
// klasörlerin sohbetleri sessizce SİLİNİR. Değişmez: kalıcılığa her zaman
// store'un tamamı gider.
//
// Aşağıdaki fake, silme semantiğini birebir taklit eder; taklit etmezse test
// gerçek regresyonu yakalayamaz (iddiayı değil kodu kilitler).

type FakeSummaryRow = {
  id: string;
  name: string;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
  workspace: string;
  provider: string;
  model: string;
  agent_mode: string | null;
  message_count: number;
  preview: string;
};

/** Snapshot yazımını gerçek SQL semantiğiyle taklit eden fake DB (özet tablosu dahil). */
function snapshotDb(): SqlDatabase & {
  rows: Map<string, string>;
  summaries: Map<string, FakeSummaryRow>;
} {
  const rows = new Map<string, string>();
  const summaries = new Map<string, FakeSummaryRow>();
  return {
    rows,
    summaries,
    async execute(query: string, bind: unknown[] = []) {
      const q = query.trim();
      const upper = q.toUpperCase();
      if (upper.startsWith('CREATE TABLE')) return null;
      if (upper.startsWith('INSERT OR REPLACE INTO SESSIONS')) {
        const [id, data] = bind as [string, string];
        rows.set(String(id), String(data));
        return null;
      }
      if (upper.startsWith('INSERT OR REPLACE INTO SESSION_SUMMARIES')) {
        const v = bind as [
          string,
          string,
          number,
          number,
          number | null,
          string,
          string,
          string,
          string | null,
          number,
          string,
        ];
        summaries.set(String(v[0]), {
          id: String(v[0]),
          name: String(v[1]),
          created_at: Number(v[2]),
          updated_at: Number(v[3]),
          deleted_at: v[4] == null ? null : Number(v[4]),
          workspace: String(v[5]),
          provider: String(v[6]),
          model: String(v[7]),
          agent_mode: v[8] == null ? null : String(v[8]),
          message_count: Number(v[9]),
          preview: String(v[10]),
        });
        return null;
      }
      if (upper.startsWith('DELETE FROM SESSIONS WHERE ID =')) {
        rows.delete(String(bind[0]));
        return null;
      }
      if (upper.startsWith('DELETE FROM SESSIONS')) {
        // `id != $1` / `id != $1 AND id NOT IN (…)`: bağlanan kimlikler korunur.
        const keep = new Set((bind as unknown[]).map(String));
        for (const id of [...rows.keys()]) {
          if (!keep.has(id)) rows.delete(id);
        }
        return null;
      }
      if (upper.startsWith('DELETE FROM SESSION_SUMMARIES WHERE ID =')) {
        summaries.delete(String(bind[0]));
        return null;
      }
      if (upper.startsWith('DELETE FROM SESSION_SUMMARIES')) {
        if (upper.includes('NOT IN')) {
          const keep = new Set((bind as unknown[]).map(String));
          for (const id of [...summaries.keys()]) {
            if (!keep.has(id)) summaries.delete(id);
          }
        } else {
          summaries.clear();
        }
        return null;
      }
      return null;
    },
    async select<T>(query: string, bind: unknown[] = []) {
      const upper = query.trim().toUpperCase();
      if (upper.includes('FROM SESSION_SUMMARIES')) {
        if (upper.includes('WHERE ID =')) {
          const row = summaries.get(String(bind[0]));
          return (row ? [row] : []) as unknown as T;
        }
        return [...summaries.values()] as unknown as T;
      }
      if (upper.startsWith('SELECT ID FROM SESSIONS')) {
        return [...rows.keys()].map((id) => ({ id })) as unknown as T;
      }
      if (upper.includes('WHERE ID =')) {
        const id = String(bind[0]);
        const data = rows.get(id);
        return (data === undefined ? [] : [{ id, data }]) as unknown as T;
      }
      return [...rows.entries()].map(([id, data]) => ({ id, data })) as unknown as T;
    },
  };
}

function sessionAt(over: Partial<Session> & { id: string }): Session {
  return {
    name: over.id,
    createdAt: 1,
    updatedAt: 1,
    messages: [],
    provider: 'anthropic',
    model: 'claude-test',
    systemPrompt: '',
    ...over,
  };
}

describe('Adım 10 — kalıcılık: kapsam filtresi DB yazımına sızmaz', () => {
  it('iki farklı kapsamdaki oturum → İKİSİ DE satır olarak yazılır', async () => {
    const db = snapshotDb();
    const a = sessionAt({ id: 'a', workspace: '/p/a' });
    const b = sessionAt({ id: 'b', workspace: '/p/b' });

    await expect(saveSessionsToDb([a, b], 'a', db)).resolves.toBe(true);

    expect([...db.rows.keys()].sort()).toEqual(['__meta__', 'a', 'b']);
    expect(JSON.parse(db.rows.get('a')!).workspace).toBe('/p/a');
    expect(JSON.parse(db.rows.get('b')!).workspace).toBe('/p/b');
  });

  it('filtrelenmiş liste yazılırsa diğer kapsam SİLİNİR (değişmezin nedeni)', async () => {
    // Bu, kasıtlı olarak yanlış kullanımı gösterir: `filterByScope` sonucu
    // doğrudan kalıcılığa verilirse B kapsamındaki sohbet geri dönüşsüz gider.
    // Test, "tam snapshot" sözleşmesinin neden zorunlu olduğunu kilitler.
    const db = snapshotDb();
    const a = sessionAt({ id: 'a', workspace: '/p/a' });
    const b = sessionAt({ id: 'b', workspace: '/p/b' });
    await saveSessionsToDb([a, b], 'a', db);
    expect([...db.rows.keys()].sort()).toEqual(['__meta__', 'a', 'b']);

    // Yalnız A kapsamındaki liste → B silinir.
    await saveSessionsToDb([a], 'a', db);
    expect([...db.rows.keys()].sort()).toEqual(['__meta__', 'a']);
    expect(db.rows.has('b')).toBe(false);
  });

  it('klasörsüz (eski) oturum kapsamlı oturumlarla birlikte korunur', async () => {
    const db = snapshotDb();
    const legacy = sessionAt({ id: 'old' }); // `workspace` alanı YOK
    const scoped = sessionAt({ id: 'new', workspace: '/p/a' });
    await saveSessionsToDb([legacy, scoped], 'new', db);

    expect([...db.rows.keys()].sort()).toEqual(['__meta__', 'new', 'old']);
    expect('workspace' in JSON.parse(db.rows.get('old')!)).toBe(false);
  });

  it('roundtrip: iki kapsam da DB’den geri okunur (uçtan uca sızma yok)', async () => {
    const db = snapshotDb();
    await saveSessionsToDb(
      [sessionAt({ id: 'a', workspace: '/p/a' }), sessionAt({ id: 'b', workspace: '/p/b' })],
      'b',
      db,
    );

    const loaded = await loadSessionsFromDb(db);
    expect(loaded).not.toBeNull();
    expect(loaded!.sessions.map((s) => s.id).sort()).toEqual(['a', 'b']);
    expect(loaded!.sessions.map((s) => s.workspace).sort()).toEqual(['/p/a', '/p/b']);
    expect(loaded!.activeSessionId).toBe('b');
  });

  it('kapsam dışı oturum arşivli olsa da yazılır (arşiv görünümü süzmez, kalıcılık süzmez)', async () => {
    const db = snapshotDb();
    const archived = sessionAt({ id: 'arch', workspace: '/p/b', deletedAt: 123 });
    const active = sessionAt({ id: 'cur', workspace: '/p/a' });
    await saveSessionsToDb([active, archived], 'cur', db);

    expect(db.rows.has('arch')).toBe(true);
    expect(JSON.parse(db.rows.get('arch')!).deletedAt).toBe(123);
  });
});

describe('Faz 11 (P2-13) — arşiv lazy-load', () => {
  const msg = (id: string, content: string) => ({
    id,
    role: 'user' as const,
    content,
    timestamp: 1,
  });

  function activeSession(): Session {
    return sessionAt({
      id: 'cur',
      workspace: '/p/a',
      messages: [msg('m1', 'güncel sohbet')],
    });
  }

  function archivedSession(): Session {
    return sessionAt({
      id: 'arch',
      workspace: '/p/b',
      deletedAt: 123,
      messages: [msg('m1', 'gizli eski sohbet'), { ...msg('m2', 'son'), role: 'assistant' }],
    });
  }

  it('boot: arşivsiz tam gövdeyle, arşivli gövdesiz stub olarak yüklenir', async () => {
    const db = snapshotDb();
    await saveSessionsToDb([activeSession(), archivedSession()], 'cur', db);

    const loaded = await loadSessionsFromDb(db);
    expect(loaded).not.toBeNull();
    const active = loaded!.sessions.find((s) => s.id === 'cur')!;
    const archived = loaded!.sessions.find((s) => s.id === 'arch')!;
    expect(isSessionStub(active)).toBe(false);
    expect(active.messages).toHaveLength(1);
    expect(isSessionStub(archived)).toBe(true);
    expect(archived.messages).toEqual([]);
    expect(archived.bodyUnloaded).toBe(true);
    expect(archived.deletedAt).toBe(123);
    expect(archived.workspace).toBe('/p/b');
    expect(sessionMessageCountOf(archived)).toBe(2);
    expect(archived.preview).toBe('gizli eski sohbet');
    expect(loaded!.activeSessionId).toBe('cur');

    // Gövde yalnız istendiğinde DB'den okunur.
    const body = await loadSessionBodyFromDb('arch', db);
    expect(body).not.toBeNull();
    expect(body!.messages).toHaveLength(2);
    expect(body!.messages[0].content).toBe('gizli eski sohbet');
  });

  it('stub kaydı gövde satırına dokunmaz, özeti günceller (prune gövdeyi korur)', async () => {
    const db = snapshotDb();
    const archived = archivedSession();
    await saveSessionsToDb([activeSession(), archived], 'cur', db);
    const beforeBody = db.rows.get('arch');

    const renamedStub = { ...makeSessionStub(archived), name: 'Yeni Ad' };
    await saveSessionsToDb([activeSession(), renamedStub], 'cur', db);

    // Gövde satırı aynen korunur (boş stub JSON'u yazılmadı).
    expect(db.rows.get('arch')).toBe(beforeBody);
    expect(JSON.parse(db.rows.get('arch')!).messages).toHaveLength(2);
    // Özet yeni adı taşır.
    expect(db.summaries.get('arch')?.name).toBe('Yeni Ad');
    expect(db.summaries.get('arch')?.deleted_at).toBe(123);
  });

  it('kısmi yazmada deletedIds hem gövdeyi hem özeti siler', async () => {
    const db = snapshotDb();
    await saveSessionsToDb([activeSession(), archivedSession()], 'cur', db);

    await saveSessionsToDb([], 'cur', db, { prune: false, deletedIds: ['arch'] });
    expect(db.rows.has('arch')).toBe(false);
    expect(db.summaries.has('arch')).toBe(false);
    expect(db.rows.has('cur')).toBe(true);
  });

  it('eski DB (özet tablosu boş) ilk yüklemede özetlenir; arşivli stub döner', async () => {
    const db = snapshotDb();
    const active = activeSession();
    const archived = archivedSession();
    // Eski sürüm: yalnız `sessions` + `__meta__` satırları vardı.
    db.rows.set('cur', JSON.stringify(active));
    db.rows.set('arch', JSON.stringify(archived));
    db.rows.set('__meta__', JSON.stringify({ activeSessionId: 'cur' }));

    const loaded = await loadSessionsFromDb(db);
    expect(loaded).not.toBeNull();
    expect(loaded!.sessions.find((s) => s.id === 'cur')!.messages).toHaveLength(1);
    const stub = loaded!.sessions.find((s) => s.id === 'arch')!;
    expect(isSessionStub(stub)).toBe(true);
    expect(stub.messages).toEqual([]);
    expect(stub.preview).toBe('gizli eski sohbet');
    // Özet tablosu dolduruldu.
    expect(db.summaries.has('cur')).toBe(true);
    expect(db.summaries.has('arch')).toBe(true);
    expect(db.summaries.get('arch')?.message_count).toBe(2);
  });

  it('özeti olup gövdesi kalmamış oturum özet tablosundan da düşer', async () => {
    const db = snapshotDb();
    await saveSessionsToDb([activeSession(), archivedSession()], 'cur', db);
    // Gövdeyi dışarıdan kaldır (bozuk/yetim özet).
    db.rows.delete('arch');

    const loaded = await loadSessionsFromDb(db);
    expect(loaded!.sessions.map((s) => s.id)).toEqual(['cur']);
    expect(db.summaries.has('arch')).toBe(false);
  });
});

describe('C4 — usage_events.agent_id', () => {
  const event = (over: Partial<UsageEvent> = {}): UsageEvent => ({
    id: 'u1',
    ts: 1000,
    sessionId: 's1',
    provider: 'anthropic',
    model: 'claude-opus-5-5',
    inputTokens: 10,
    outputTokens: 20,
    reasoningTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    latencyMs: 0,
    ttftMs: 0,
    status: 'ok',
    costUsd: 0.01,
    estimated: 0,
    toolMs: 0,
    ...over,
  });

  it('agentId yazılır ve geri okunur', async () => {
    const db = fakeUsageDb();
    await appendUsageEvent(event({ agentId: 'reviewer' }), db);
    const rows = await readUsageEvents(db);
    expect(rows[0].agentId).toBe('reviewer');
  });

  it('agentId verilmezse `lead` yazılır', async () => {
    const db = fakeUsageDb();
    await appendUsageEvent(event(), db);
    expect(db.rows[0].agent_id).toBe('lead');
  });

  it('agent_id kolonu olmayan eski satır agentId taşımaz (lead sayılır)', async () => {
    const db = fakeUsageDb();
    // Eski kayıt: agent_id kolonu NULL.
    db.rows.push({
      id: 'old',
      ts: 1,
      session_id: 's1',
      provider: 'openai',
      model: 'gpt-5',
      project: null,
      input_tokens: 1,
      output_tokens: 2,
      reasoning_tokens: 0,
      cache_read_tokens: 0,
      cache_write_tokens: 0,
      latency_ms: 0,
      ttft_ms: 0,
      status: 'ok',
      cost_usd: 0,
      estimated: 0,
      tool_name: null,
      tool_ms: 0,
      agent_id: null,
    });
    const rows = await readUsageEvents(db);
    expect(rows[0].agentId).toBeUndefined();
  });
});

/** DELETE desteği olan sahte DB: `ts < $1` budamasını test eder. */
function retentionDb(usageTs: number[], auditTs: number[]): SqlDatabase {
  const usage = usageTs.map((ts, i) => ({ id: `u${i}`, ts }));
  const audit = auditTs.map((ts, i) => ({ id: `a${i}`, ts }));
  return {
    async execute(query: string, bind?: unknown[]) {
      const q = query.trim().toUpperCase();
      if (q.includes('DELETE FROM USAGE_EVENTS')) {
        const cutoff = Number((bind ?? [])[0] ?? 0);
        const before = usage.length;
        for (let i = usage.length - 1; i >= 0; i--) if (usage[i].ts < cutoff) usage.splice(i, 1);
        return { rowsAffected: before - usage.length };
      }
      if (q.includes('DELETE FROM AUDIT_LOG')) {
        const cutoff = Number((bind ?? [])[0] ?? 0);
        const before = audit.length;
        for (let i = audit.length - 1; i >= 0; i--) if (audit[i].ts < cutoff) audit.splice(i, 1);
        return { rowsAffected: before - audit.length };
      }
      return null;
    },
    async select<T>(): Promise<T> {
      return [...usage, ...audit] as unknown as T;
    },
  };
}

describe('createSessionPersister (kısmi yazma)', () => {
  const mkSession = (id: string, over: Partial<Session> = {}): Session =>
    ({
      id,
      name: id,
      messages: [],
      model: 'claude-sonnet-4-5',
      provider: 'anthropic',
      createdAt: 1,
      updatedAt: 1,
      ...over,
    }) as Session;

  it('ilk yazma tam senkron, sonrakiler yalnız kirleneni gönderir', () => {
    const calls: Array<{ ids: string[]; options?: unknown }> = [];
    const p = createSessionPersister(
      (sessions, _active, options) => calls.push({ ids: sessions.map((s) => s.id), options }),
      0,
      { partial: true },
    );
    const a = mkSession('a');
    const b = mkSession('b');
    p.schedule([a, b], 'a');
    p.flush();
    expect(calls.length).toBe(1);
    expect(calls[0].ids).toEqual(['a', 'b']);
    expect(calls[0].options).toBeUndefined();

    // Yalnız a değişti → yalnız a gönderilir.
    const a2 = mkSession('a', { updatedAt: 2 });
    p.schedule([a2, b], 'a');
    p.flush();
    expect(calls[1].ids).toEqual(['a']);
    expect(calls[1].options).toEqual({ prune: false, deletedIds: [] });
  });

  it('hiçbir şey değişmeden schedule → yazma yok', () => {
    const calls: string[][] = [];
    const p = createSessionPersister((sessions) => calls.push(sessions.map((s) => s.id)), 0, {
      partial: true,
    });
    const a = mkSession('a');
    p.schedule([a], 'a');
    p.flush();
    p.schedule([a], 'a');
    p.flush();
    expect(calls.length).toBe(1);
  });

  it('silinen oturum deletedIds ile bildirilir', () => {
    const calls: Array<{ ids: string[]; options?: { deletedIds?: string[] } }> = [];
    const p = createSessionPersister(
      (sessions, _active, options) =>
        calls.push({ ids: sessions.map((s) => s.id), options: options as never }),
      0,
      { partial: true },
    );
    const a = mkSession('a');
    const b = mkSession('b');
    p.schedule([a, b], 'a');
    p.flush();
    // b silindi.
    p.schedule([a], 'a');
    p.flush();
    expect(calls[1].ids).toEqual([]);
    expect(calls[1].options?.deletedIds).toEqual(['b']);
  });

  it('partial kapalıyken her yazma tam senkron (eski davranış)', () => {
    const calls: string[][] = [];
    const p = createSessionPersister((sessions) => calls.push(sessions.map((s) => s.id)), 0);
    const a = mkSession('a');
    p.schedule([a], 'a');
    p.flush();
    p.schedule([a], 'a');
    p.flush();
    expect(calls.length).toBe(2);
    expect(calls[1]).toEqual(['a']);
  });
});

describe('retansiyon (pruneOldRecords)', () => {
  it('90 günden eski usage_events ve audit_log satırlarını siler', async () => {
    const now = Date.now();
    const old = now - 100 * 24 * 60 * 60 * 1000;
    const fresh = now - 10 * 24 * 60 * 60 * 1000;
    const db = retentionDb([old, fresh], [old, fresh, old]);
    const res = await pruneOldRecords(RETENTION_DAYS, db);
    expect(res.usage).toBe(1);
    expect(res.audit).toBe(2);
    const left = (await db.select<Array<{ id: string }>>('SELECT *')) ?? [];
    expect(left.length).toBe(2);
  });

  it('kaç gün parametresi uygulanır', async () => {
    const now = Date.now();
    const db = retentionDb([now - 2 * 24 * 60 * 60 * 1000], [now - 2 * 24 * 60 * 60 * 1000]);
    const res = await pruneOldRecords(1, db);
    expect(res.usage).toBe(1);
    expect(res.audit).toBe(1);
  });

  it('sweepRetentionOnce yalnız bir kez çalışır', async () => {
    resetRetentionSweep();
    const now = Date.now();
    const oldRow = { id: 'x', ts: now - 200 * 24 * 60 * 60 * 1000 };
    const db = retentionDb([oldRow.ts], []);
    await sweepRetentionOnce(db);
    // İlk süpürme eski satırı sildi.
    expect((await db.select<Array<{ id: string }>>('SELECT *')).length).toBe(0);
    // Bayrak nedeniyle ikinci çağrı yeni eklenmiş eski satıra dokunmaz.
    const db2 = retentionDb([oldRow.ts], []);
    await sweepRetentionOnce(db2);
    expect((await db2.select<Array<{ id: string }>>('SELECT *')).length).toBe(1);
  });
});
