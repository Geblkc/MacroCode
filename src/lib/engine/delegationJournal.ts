/**
 * Kalıcı delegasyon günlüğü — `delegate` çağrılarının görev listesi, tamamlanan
 * sonuçları ve yarıda kalan worker'ların kaldığı noktayı SQLite'ta tutar.
 *
 * Amaç: uygulama worker koşarken/onay beklerken kapanırsa aynı `delegate`
 * çağrısı yeniden sürüldüğünde:
 * - tamamlanmış görevler **tekrar koşturulmaz** (yan etki tekrarı yok),
 * - onay bekleyen worker kendi `runState`'iyle kaldığı yerden sürer,
 * - yazma görevi yarıda kesilmişse sessizce yeniden koşturulmaz; dürüst hata
 *   sonucu döner (kısmi yazma riskini tekrarlamamak için).
 *
 * `approvals.ts` ile aynı desen: bellek önbelleği + SQLite; DB yoksa/hatalıysa
 * localStorage yedeği. Günlük kaydı kritik değil — yazılamazsa delegasyon
 * normal akışına devam eder.
 */
import type { AgentHistoryItem } from './agent';
import type { UsageLike } from './types';
import { executeSqlWrite, openSql } from '../db';

export const DELEGATION_JOURNAL_TABLE_SQL =
  'CREATE TABLE IF NOT EXISTS team_delegation_journal (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, data TEXT NOT NULL, updated_at INTEGER NOT NULL);';

export const JOURNAL_STORAGE_KEY = 'macrocode-delegation-journal';
/** Süresi geçmiş aktif günlükleri sınırla (bellek/disk şişmesin). */
export const JOURNAL_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export interface JournalTask {
  agentId: string;
  task: string;
  files?: string[];
}

export interface JournalOutcome {
  task: JournalTask;
  ok: boolean;
  text: string;
  steps: number;
  worktree?: {
    branch: string;
    path: string;
    committed: boolean;
    commitSha?: string;
    fileCount?: number;
    insertions?: number;
    deletions?: number;
    outOfScope?: string[];
  };
  durationMs?: number;
  usage?: UsageLike;
}

export interface JournalWorkerState {
  runId: string;
  /** Worker `needs-approval` ile durduğunda serileştirilmiş run durumu. */
  runState?: string;
  branch?: string;
  worktreePath?: string;
}

export interface DelegationJournalEntry {
  callId: string;
  sessionId: string;
  leadRunId?: string;
  tasks: JournalTask[];
  outcomes: Array<JournalOutcome | null>;
  workers: Array<JournalWorkerState | null>;
  /** `delegate` çağrısı anındaki lead run durumu (restart'ta sürmek için). */
  leadState?: string;
  createdAt: number;
  updatedAt: number;
}

export interface DelegationJournalStore {
  load(callId: string): Promise<DelegationJournalEntry | null>;
  save(entry: DelegationJournalEntry): Promise<void>;
  delete(callId: string): Promise<void>;
  /** Boot kurtarması: tüm kayıtlar (isteğe bağlı oturum filtresi). */
  list(sessionId?: string): Promise<DelegationJournalEntry[]>;
}

export interface JournalDb {
  execute(query: string, bindValues?: unknown[]): Promise<unknown>;
  select<T>(query: string, bindValues?: unknown[]): Promise<T>;
}

const memory = new Map<string, DelegationJournalEntry>();

function parseEntry(raw: unknown): DelegationJournalEntry | null {
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!raw || typeof raw !== 'object') return null;
  const e = raw as Partial<DelegationJournalEntry>;
  if (typeof e.callId !== 'string' || typeof e.sessionId !== 'string') return null;
  if (!Array.isArray(e.tasks)) return null;
  const outcomes = Array.isArray(e.outcomes)
    ? e.tasks.map((_, i) => (e.outcomes as Array<JournalOutcome | null>)[i] ?? null)
    : e.tasks.map(() => null);
  const workers = Array.isArray(e.workers)
    ? e.tasks.map((_, i) => (e.workers as Array<JournalWorkerState | null>)[i] ?? null)
    : e.tasks.map(() => null);
  return {
    callId: e.callId,
    sessionId: e.sessionId,
    ...(typeof e.leadRunId === 'string' ? { leadRunId: e.leadRunId } : {}),
    tasks: e.tasks as JournalTask[],
    outcomes,
    workers,
    ...(typeof e.leadState === 'string' ? { leadState: e.leadState } : {}),
    createdAt: typeof e.createdAt === 'number' ? e.createdAt : Date.now(),
    updatedAt: typeof e.updatedAt === 'number' ? e.updatedAt : Date.now(),
  };
}

function readStored(): DelegationJournalEntry[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(JOURNAL_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => parseEntry(item))
      .filter((item): item is DelegationJournalEntry => item !== null);
  } catch {
    return [];
  }
}

function writeStored(items: DelegationJournalEntry[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Depolama dolu/kapalı; bellek yedeği yeterli.
  }
}

function storeLocally(entry: DelegationJournalEntry): void {
  const next = readStored().filter((e) => e.callId !== entry.callId);
  next.push(entry);
  writeStored(next);
}

function removeLocally(callId: string): void {
  const current = readStored();
  const next = current.filter((e) => e.callId !== callId);
  if (next.length !== current.length) writeStored(next);
}

function memoryList(sessionId?: string): DelegationJournalEntry[] {
  const merged = new Map<string, DelegationJournalEntry>();
  for (const e of memory.values()) {
    if (!sessionId || e.sessionId === sessionId) merged.set(e.callId, e);
  }
  for (const e of readStored()) {
    if (!sessionId || e.sessionId === sessionId) merged.set(e.callId, e);
  }
  return [...merged.values()].sort((a, b) => a.updatedAt - b.updatedAt);
}

async function openJournalDb(db?: JournalDb): Promise<JournalDb | null> {
  if (db) return db;
  return openSql();
}

function rowToEntry(row: { data: string }): DelegationJournalEntry | null {
  return parseEntry(row.data);
}

/** Günlüğü kaydeder (INSERT OR REPLACE). DB yoksa/hatalıysa yerel yedeğe yazar. */
export async function saveJournalEntry(
  entry: DelegationJournalEntry,
  db?: JournalDb,
): Promise<void> {
  const copy: DelegationJournalEntry = { ...entry, updatedAt: Date.now() };
  memory.set(copy.callId, copy);
  const odb = await openJournalDb(db);
  if (!odb) {
    storeLocally(copy);
    return;
  }
  try {
    await executeSqlWrite(
      (sqlDb) =>
        sqlDb.execute(
          'INSERT OR REPLACE INTO team_delegation_journal (id, session_id, data, updated_at) VALUES ($1, $2, $3, $4)',
          [copy.callId, copy.sessionId, JSON.stringify(copy), copy.updatedAt],
        ),
      odb,
    );
    removeLocally(copy.callId);
  } catch {
    storeLocally(copy);
  }
}

export async function loadJournalEntry(
  callId: string,
  db?: JournalDb,
): Promise<DelegationJournalEntry | null> {
  const odb = await openJournalDb(db);
  if (!odb) {
    const local = readStored().find((e) => e.callId === callId);
    return local ?? memory.get(callId) ?? null;
  }
  try {
    const rows = await executeSqlWrite(
      (sqlDb) =>
        sqlDb.select<Array<{ data: string }>>(
          'SELECT data FROM team_delegation_journal WHERE id = $1',
          [callId],
        ),
      odb,
    );
    const fromDb = rows.length > 0 ? rowToEntry(rows[0]) : null;
    return fromDb ?? memory.get(callId) ?? null;
  } catch {
    return memory.get(callId) ?? readStored().find((e) => e.callId === callId) ?? null;
  }
}

export async function listJournalEntries(
  sessionId?: string,
  db?: JournalDb,
): Promise<DelegationJournalEntry[]> {
  const odb = await openJournalDb(db);
  let result: DelegationJournalEntry[] = [];
  if (odb) {
    try {
      const rows = await executeSqlWrite(
        (sqlDb) =>
          sessionId
            ? sqlDb.select<Array<{ data: string }>>(
                'SELECT data FROM team_delegation_journal WHERE session_id = $1 ORDER BY updated_at ASC',
                [sessionId],
              )
            : sqlDb.select<Array<{ data: string }>>(
                'SELECT data FROM team_delegation_journal ORDER BY updated_at ASC',
              ),
        odb,
      );
      result = rows.map(rowToEntry).filter((e): e is DelegationJournalEntry => e !== null);
    } catch {
      result = [];
    }
  }
  // Bellek + yerel yedekle birleştir (henüz DB'ye yazılamamış kayıtlar dahil).
  const byId = new Map(result.map((e) => [e.callId, e] as const));
  for (const e of memoryList(sessionId)) {
    if (!byId.has(e.callId)) byId.set(e.callId, e);
  }
  const cutoff = Date.now() - JOURNAL_MAX_AGE_MS;
  return [...byId.values()]
    .filter((e) => e.updatedAt >= cutoff)
    .sort((a, b) => a.updatedAt - b.updatedAt);
}

export async function deleteJournalEntry(callId: string, db?: JournalDb): Promise<void> {
  memory.delete(callId);
  removeLocally(callId);
  const odb = await openJournalDb(db);
  if (!odb) return;
  try {
    await executeSqlWrite(
      (sqlDb) => sqlDb.execute('DELETE FROM team_delegation_journal WHERE id = $1', [callId]),
      odb,
    );
  } catch {
    // Best-effort temizlik; kayıt süresi dolunca listelemede elenir.
  }
}

/** Test/oturum kapanışı: bellek kayıtlarını temizler. */
export function clearJournalMemory(): void {
  memory.clear();
}

/** SQLite tabanlı varsayılan store (useAgent TeamDeps'e bunu geçirir). */
export const delegationJournalStore: DelegationJournalStore = {
  load: (callId) => loadJournalEntry(callId),
  save: (entry) => saveJournalEntry(entry),
  delete: (callId) => deleteJournalEntry(callId),
  list: (sessionId) => listJournalEntries(sessionId),
};

/** Gelecekteki leadState çözümü için yardımcı: state'in pending çağrıları. */
export function journalLeadPendingCall(stateJson: string | undefined): string | null {
  if (!stateJson) return null;
  try {
    const state = JSON.parse(stateJson) as {
      pending?: Array<{ call?: { id?: string }; autoResume?: boolean }>;
    };
    const auto = state.pending?.find((p) => p.autoResume && p.call?.id);
    return auto?.call?.id != null ? String(auto.call.id) : null;
  } catch {
    return null;
  }
}

/** Tip uyumu: günlük görevi `DelegateTask` ile aynı alanları taşır. */
export type { AgentHistoryItem };
