import type { AgentMode, Provider, Session, UsageEvent } from '../types';
import { migrateProviderModel, PROVIDER_IDS } from './providers';
import { normalizeAgentMode } from './engine/agentModes';
import { normalizeThinkingLevel } from './providers/thinking';
import { normalizeScope } from './workspaceScope';
import { normalizeTeamTasks } from './engine/teamTasks';
import {
  archiveMetaOf,
  isSessionStub,
  stubFromArchiveMeta,
  type SessionArchiveMeta,
} from './sessionArchive';
import { isTauri } from './tauri';
import { logError, logInfo, redact } from './logger';
import { errorMessage, isDatabaseBusyError } from './dbErrors';
import { perfNow, perfRecordDbSave } from './perf';
import { secureRandomId } from './randomId';

export const DB_URL = 'sqlite:sessions.db';
export const SESSIONS_TABLE_SQL =
  'CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, data TEXT NOT NULL);';
/**
 * Faz 11 (P2-13) — hafif oturum özetleri. Boot'ta tüm arşiv gövdelerini
 * ayrıştırmamak için metadata bu tablodan okunur; tam gövde `sessions`
 * tablosunda kalır ve yalnız geri yüklemede (`loadSessionBodyFromDb`) çekilir.
 */
export const SESSION_SUMMARIES_TABLE_SQL =
  "CREATE TABLE IF NOT EXISTS session_summaries (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0, deleted_at INTEGER, workspace TEXT NOT NULL DEFAULT '', provider TEXT NOT NULL DEFAULT '', model TEXT NOT NULL DEFAULT '', agent_mode TEXT, message_count INTEGER NOT NULL DEFAULT 0, preview TEXT NOT NULL DEFAULT '');";
const SUMMARY_UPSERT_SQL =
  'INSERT OR REPLACE INTO session_summaries (id, name, created_at, updated_at, deleted_at, workspace, provider, model, agent_mode, message_count, preview) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)';
export const PENDING_APPROVALS_TABLE_SQL =
  'CREATE TABLE IF NOT EXISTS pending_approvals (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, call_data TEXT NOT NULL, run_state TEXT, created_at INTEGER NOT NULL, agent_id TEXT, run_id TEXT);';
export const TEAM_JOURNAL_TABLE_SQL =
  'CREATE TABLE IF NOT EXISTS team_delegation_journal (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, data TEXT NOT NULL, updated_at INTEGER NOT NULL);';
export const AUDIT_TABLE_SQL =
  'CREATE TABLE IF NOT EXISTS audit_log (id TEXT PRIMARY KEY, ts INTEGER NOT NULL, session_id TEXT NOT NULL, tool TEXT NOT NULL, args_preview TEXT NOT NULL, decision TEXT NOT NULL, result TEXT NOT NULL);';

export const USAGE_TABLE_SQL =
  "CREATE TABLE IF NOT EXISTS usage_events (id TEXT PRIMARY KEY, ts INTEGER NOT NULL, session_id TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL, project TEXT, input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0, reasoning_tokens INTEGER NOT NULL DEFAULT 0, cache_read_tokens INTEGER NOT NULL DEFAULT 0, cache_write_tokens INTEGER NOT NULL DEFAULT 0, latency_ms INTEGER NOT NULL DEFAULT 0, ttft_ms INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'ok', cost_usd REAL NOT NULL DEFAULT 0, estimated INTEGER NOT NULL DEFAULT 0, tool_name TEXT, tool_ms INTEGER NOT NULL DEFAULT 0, agent_id TEXT);";

const META_ID = '__meta__';

/** @tauri-apps/plugin-sql Database'in kullandigimiz alt kumesi (testte fake'lenebilir). */
export interface SqlDatabase {
  execute(query: string, bindValues?: unknown[]): Promise<unknown>;
  select<T>(query: string, bindValues?: unknown[]): Promise<T>;
}

/**
 * SQLite yazma kuyruğu.
 *
 * `tauri-plugin-sql` bağlantı havuzu kullanır ve her `execute` çağrısı
 * farklı bir bağlantıya düşebilir. Bu nedenle `BEGIN`/`COMMIT` komutlarını
 * ayrı `execute` çağrılarıyla göndermek güvenli değildir: transaction bir
 * bağlantıda açılıp diğerinde kapatılabiliyor ve kilitli bağlantı havuzda
 * kalıyordu. Buna ek olarak agent döngüsünde audit/usage/onay yazmaları
 * birbirleriyle yarışıyordu.
 *
 * Tüm uygulama içi yazmaları bu kuyrukta sıraya alıyoruz. Okuma işlemleri
 * WAL modunda yazıcıyı bloklamaz.
 */
let sqlWriteTail: Promise<void> = Promise.resolve();

/** Verilen yazma işlemini uygulama içi FIFO kuyruğuna alır. */
export function withSqlWriteLock<T>(operation: () => Promise<T>): Promise<T> {
  const result = sqlWriteTail.then(operation, operation);
  // Kuyruk zinciri her zaman çözülmüş bir Promise olarak devam etmeli;
  // aksi halde bir hata sonraki tüm yazmaları reddedilmiş kabul eder.
  sqlWriteTail = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

/** SQLITE_BUSY için kısa, sınırlı yeniden denemeler. */
const SQLITE_BUSY_RETRY_DELAYS_MS = [50];

async function retrySqliteBusy<T>(operation: () => Promise<T>): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= SQLITE_BUSY_RETRY_DELAYS_MS.length; attempt++) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      if (!isDatabaseBusyError(error) || attempt === SQLITE_BUSY_RETRY_DELAYS_MS.length) {
        throw error;
      }
      await new Promise<void>((resolve) => {
        setTimeout(resolve, SQLITE_BUSY_RETRY_DELAYS_MS[attempt]);
      });
    }
  }
  throw lastError;
}

/**
 * Tek bir yazma işlemini sıraya alır ve geçici SQLite kilitlerini yeniden dener.
 * Tablo oluşturma gibi ek işlemler çağıran taraflara bırakılmıştır.
 */
export async function executeSqlWrite<T>(
  operation: (db: SqlDatabase) => Promise<T>,
  provided?: SqlDatabase,
): Promise<T> {
  const db = await openDb(provided);
  if (!db) throw new Error('SQLite veritabanı açılamadı');
  try {
    const result = await withSqlWriteLock(() => retrySqliteBusy(() => operation(db)));
    lastDbError = null;
    return result;
  } catch (error) {
    lastDbError = errorMessage(error);
    logError('db.write.failed', { error: lastDbError });
    throw error;
  }
}

interface SessionRow {
  id: string;
  data: string;
}

interface SessionIdRow {
  id: string;
}

interface SessionSummaryDbRow {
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
}

interface SessionSummaryPayload {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
  workspace: string;
  provider: string;
  model: string;
  agentMode: string | null;
  messageCount: number;
  preview: string;
}

function summaryPayloadOf(meta: SessionArchiveMeta): SessionSummaryPayload {
  return {
    id: meta.id,
    name: meta.name,
    createdAt: meta.createdAt,
    updatedAt: meta.updatedAt,
    deletedAt: meta.deletedAt ?? null,
    workspace: meta.workspace,
    provider: meta.provider,
    model: meta.model,
    agentMode: meta.agentMode ?? null,
    messageCount: meta.messageCount,
    preview: meta.preview,
  };
}

function summaryBindValues(row: SessionSummaryPayload): unknown[] {
  return [
    row.id,
    row.name,
    row.createdAt,
    row.updatedAt,
    row.deletedAt,
    row.workspace,
    row.provider,
    row.model,
    row.agentMode,
    row.messageCount,
    row.preview,
  ];
}

function metaFromSummaryRow(row: SessionSummaryDbRow): SessionArchiveMeta {
  const provider = (PROVIDER_IDS as string[]).includes(row.provider)
    ? (row.provider as Provider)
    : 'anthropic';
  const agentMode: AgentMode | undefined =
    typeof row.agent_mode === 'string' && row.agent_mode
      ? normalizeAgentMode(row.agent_mode, 'plan')
      : undefined;
  return {
    id: row.id,
    name: row.name || '',
    createdAt: Number(row.created_at) || 0,
    updatedAt: Number(row.updated_at) || 0,
    ...(typeof row.deleted_at === 'number' ? { deletedAt: row.deleted_at } : {}),
    workspace: normalizeScope(row.workspace),
    provider,
    model: row.model || '',
    ...(agentMode ? { agentMode } : {}),
    messageCount: Number(row.message_count) || 0,
    preview: row.preview || '',
  };
}

/** Okuma yolundaki seyrek yazmaları (şema/migration) uygulama yazma kuyruğuna alır. */
function queuedExecute(db: SqlDatabase, query: string, bind?: unknown[]): Promise<unknown> {
  return withSqlWriteLock(() => retrySqliteBusy(() => db.execute(query, bind)));
}

const SESSION_ID_CHUNK = 400;

/**
 * Verilen kimliklerin tam gövde satırlarını parçalı sorguyla okur.
 * Fake/test DB sorguyu yok sayıp tüm satırları dönebilir → istenen küme
 * JS'te süzülür.
 */
async function selectSessionRowsByIds(
  db: SqlDatabase,
  ids: readonly string[],
): Promise<SessionRow[]> {
  const wanted = new Set(ids);
  const seen = new Set<string>();
  const out: SessionRow[] = [];
  for (let i = 0; i < ids.length; i += SESSION_ID_CHUNK) {
    const chunk = ids.slice(i, i + SESSION_ID_CHUNK);
    const placeholders = chunk.map((_, j) => `$${j + 1}`).join(', ');
    const rows = await db.select<SessionRow[]>(
      `SELECT id, data FROM sessions WHERE id IN (${placeholders})`,
      chunk,
    );
    for (const row of rows) {
      if (!row || row.id === META_ID || !wanted.has(row.id)) continue;
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      out.push(row);
    }
  }
  return out;
}

/**
 * Son DB acma hatası (diagnostik için; `null` = sorun yok).
 *
 * Faz 7 A1: `sql:default` izni `allow-execute` icermiyordu; `db.execute()`
 * sessizce basarisiz oluyor ve tum kalicilik localStorage'a duserdi. Artik hata
 * yutulmuyor — `sqlError()` ile okunur, boot'ta kullaniciya uyari olarak gosterilir.
 */
let lastDbError: string | null = null;

/** Son SQL acma/erisim hatasının mesajı (yoksa `null`). */
export function sqlError(): string | null {
  return lastDbError;
}

/**
 * Bağlantı önbelleği: `Database.load` + 3 CREATE TABLE her çağrıda tekrarlanmasın
 * (agent döngüsünde her tool kararı `appendAudit` çağırıyor → her seferinde 4 IPC).
 */
let dbPromise: Promise<SqlDatabase | null> | null = null;

/** SQLite'ı WAL moduna geçirir; okuyucular yazıcıyı bloklamaz. */
async function configureSqlite(db: SqlDatabase): Promise<void> {
  // WAL veritabanı kalıcı bir özelliktir; bağlantı havuzu açıldıktan sonra
  // bir kez ayarlamak yeterlidir. Mevcut bir bağlantı kilitliyse bu ayar
  // başarısız olabilir; asıl yazma işlemleri yine güvenli biçimde kuyruğa alınır.
  try {
    await retrySqliteBusy(() => db.execute('PRAGMA journal_mode = WAL'));
  } catch (error) {
    logError('db.wal.failed', { error: errorMessage(error) });
  }
  // busy_timeout bağlantı başına ayarlanır. SQLx'in varsayılanı 5 saniyedir;
  // aynı değer korunur, ancak uygulama içi yazmalar zaten FIFO kuyruğunda
  // olduğu için kalıcı bir dış kilitte agent çok uzun beklemez.
  try {
    await retrySqliteBusy(() => db.execute('PRAGMA busy_timeout = 5000'));
  } catch (error) {
    logError('db.busy_timeout.failed', { error: errorMessage(error) });
  }
}

async function openDb(provided?: SqlDatabase): Promise<SqlDatabase | null> {
  if (provided) return provided;
  if (!isTauri()) return null;
  if (!dbPromise) {
    dbPromise = (async () => {
      try {
        const { default: Database } = await import('@tauri-apps/plugin-sql');
        const db = (await Database.load(DB_URL)) as unknown as SqlDatabase;
        await configureSqlite(db);
        await db.execute(SESSIONS_TABLE_SQL);
        await db.execute(SESSION_SUMMARIES_TABLE_SQL);
        await db.execute(PENDING_APPROVALS_TABLE_SQL);
        await db.execute(AUDIT_TABLE_SQL);
        await db.execute(USAGE_TABLE_SQL);
        await db.execute(TEAM_JOURNAL_TABLE_SQL);
        // v0.2.3: usage_events tablosuna `project` kolonu eklendi. Daha önce
        // oluşturulmuş geliştirme veritabanlarında kolon yoksa ekle; hata
        // (kolon zaten var) yok sayılır.
        try {
          await db.execute('ALTER TABLE usage_events ADD COLUMN project TEXT');
        } catch {
          // Kolon zaten mevcut.
        }
        // C4: ajan bazlı kullanım kırılımı için `agent_id` kolonu. Mevcut
        // kurulumlarda kolon yoksa eklenir (hata = kolon zaten var).
        try {
          await db.execute('ALTER TABLE usage_events ADD COLUMN agent_id TEXT');
        } catch {
          // Kolon zaten mevcut.
        }
        // B2: kalıcı onay kuyruğunda ajan/run etiketi (restart sonrası
        // "hangi worker'ın onayı" bilgisi kaybolmasın).
        try {
          await db.execute('ALTER TABLE pending_approvals ADD COLUMN agent_id TEXT');
        } catch {
          // Kolon zaten mevcut.
        }
        try {
          await db.execute('ALTER TABLE pending_approvals ADD COLUMN run_id TEXT');
        } catch {
          // Kolon zaten mevcut.
        }
        lastDbError = null;
        return db;
      } catch (e) {
        lastDbError = errorMessage(e);
        logError('db.open.failed', { error: lastDbError });
        // Başarısızlıkta önbellek düşürülür → sonraki çağrı yeniden dener.
        dbPromise = null;
        return null;
      }
    })();
  }
  return dbPromise;
}

/**
 * Paylasilan SQL baglantisi (db.ts + engine/approvals.ts ayni baglantiyi kullanir).
 * `provided` verilirse test/fake kullanilir.
 */
export function openSql(provided?: SqlDatabase): Promise<SqlDatabase | null> {
  return openDb(provided);
}

/** Bir SQLite satırının `data` alanını Session'a çevirir (test edilebilir). */
export function parseSession(data: string): Session | null {
  try {
    const v = JSON.parse(data) as Partial<Session>;
    if (typeof v.id !== 'string' || !Array.isArray(v.messages)) return null;
    const s = v as Session;
    // Bölüm 9: agent modu normalize edilir. Bozuk/eski kayıtta `'PLAN'`,
    // `'plan '` gibi değerler `filterToolsForMode`'da sessizce build
    // davranışına düşüyordu → kullanıcı plan sanırken tam araç seti açılıyordu.
    // Kural: kırp/küçült (`'PLAN '` → `plan`); tanınmayan değerde **güvenli
    // taraf** olan `plan`; alan hiç yoksa dokunulmaz (oturum varsayılanı build).
    if ('agentMode' in s) {
      s.agentMode = normalizeAgentMode(s.agentMode, 'plan');
    }
    if ('thinkingLevel' in s) {
      const level = normalizeThinkingLevel(s.thinkingLevel);
      if (level) s.thinkingLevel = level;
      else delete s.thinkingLevel;
    }
    // Workspace kapsamı normalize edilir: ters eğik çizgi/sondaki ayraç
    // farkı yüzünden aynı klasör iki ayrı kapsam açmasın. Bozuk değer
    // (`42`, `{}`) veya `'/'` → klasörsüz kova (`UNSCOPED`). Eski kayıtlarda
    // alan yoksa dokunulmaz (oturum genel kovada kalır; otomatik damga YOK).
    if ('workspace' in s) {
      const scope = normalizeScope(s.workspace as unknown as string);
      if (scope) s.workspace = scope;
      else delete s.workspace;
    }
    // P1: paylaşılan takım görev panosu normalize edilir; boş/bozuk kayıt silinir.
    if ('teamTasks' in s) {
      const tasks = normalizeTeamTasks(s.teamTasks);
      if (tasks.length > 0) s.teamTasks = tasks;
      else delete s.teamTasks;
    }
    // P0-3: SQLite'ta kalmış eski model ID'lerini sessizce güncelle.
    if (typeof s.model === 'string' && s.model) {
      const provider = (PROVIDER_IDS as string[]).includes(s.provider as string)
        ? s.provider
        : 'anthropic';
      const migrated = migrateProviderModel(provider, s.model);
      s.provider = migrated.provider;
      s.model = migrated.model;
    }
    return s;
  } catch {
    return null;
  }
}

export interface LoadedSessions {
  sessions: Session[];
  activeSessionId: string | null;
}

/**
 * SQLite'tan session'lari yukler. DB yoksa/erisilemezse `null`
 * doner — cagiran localStorage'a duser (zustand persist zaten yapti).
 */
export async function loadSessionsFromDb(provided?: SqlDatabase): Promise<LoadedSessions | null> {
  const db = await openDb(provided);
  if (!db) return null;
  try {
    await queuedExecute(db, SESSION_SUMMARIES_TABLE_SQL);
    // Aktif oturum meta satırı.
    let activeSessionId: string | null = null;
    const metaRows = await db.select<SessionRow[]>('SELECT id, data FROM sessions WHERE id = $1', [
      META_ID,
    ]);
    const metaRow = metaRows.find((r) => r && r.id === META_ID);
    if (metaRow) {
      try {
        const meta = JSON.parse(metaRow.data) as { activeSessionId?: unknown };
        if (typeof meta.activeSessionId === 'string') activeSessionId = meta.activeSessionId;
      } catch {
        // Bozuk meta yok sayilir.
      }
    }
    // Gövde satırlarının kimlikleri (hafif: yalnız id sütunu).
    const bodyIds = new Set<string>();
    const idRows = await db.select<SessionIdRow[]>('SELECT id FROM sessions WHERE id != $1', [
      META_ID,
    ]);
    for (const row of idRows) {
      if (row && typeof row.id === 'string' && row.id !== META_ID) bodyIds.add(row.id);
    }

    // Özet satırları (asıl okuma — tam gövde ayrıştırılmaz).
    const metaById = new Map<string, SessionArchiveMeta>();
    const summaryRows = await db.select<SessionSummaryDbRow[]>(
      'SELECT id, name, created_at, updated_at, deleted_at, workspace, provider, model, agent_mode, message_count, preview FROM session_summaries',
    );
    for (const row of summaryRows) {
      if (!row || typeof row.id !== 'string') continue;
      metaById.set(row.id, metaFromSummaryRow(row));
    }

    // Faz 11 migration: özeti olmayan eski gövde satırları bir kez ayrıştırılıp
    // özet tablosuna yazılır. Arşivli olanlar bellek için yalnız stub'a dönüşür.
    const missing = [...bodyIds].filter((id) => !metaById.has(id));
    const loadedBodies = new Map<string, Session>();
    if (missing.length > 0) {
      const rows = await selectSessionRowsByIds(db, missing);
      for (const row of rows) {
        const parsed = parseSession(row.data);
        if (!parsed) continue;
        const meta = archiveMetaOf(parsed);
        await queuedExecute(db, SUMMARY_UPSERT_SQL, summaryBindValues(summaryPayloadOf(meta)));
        metaById.set(meta.id, meta);
        if (meta.deletedAt === undefined) loadedBodies.set(parsed.id, parsed);
      }
    }

    // Özeti olup gövdesi kalmamış (silinmiş/bozuk) kayıtlar özet tablosundan düşer.
    for (const id of [...metaById.keys()]) {
      if (!bodyIds.has(id)) {
        metaById.delete(id);
        await queuedExecute(db, 'DELETE FROM session_summaries WHERE id = $1', [id]);
      }
    }

    // Arşivsiz oturumların gövdeleri belleğe yüklenir; arşivliler stub kalır.
    const toLoad = [...metaById.values()]
      .filter((meta) => meta.deletedAt === undefined && !loadedBodies.has(meta.id))
      .map((meta) => meta.id);
    if (toLoad.length > 0) {
      const rows = await selectSessionRowsByIds(db, toLoad);
      for (const row of rows) {
        const parsed = parseSession(row.data);
        if (parsed) loadedBodies.set(parsed.id, parsed);
      }
    }

    const sessions: Session[] = [];
    for (const meta of metaById.values()) {
      if (meta.deletedAt !== undefined) {
        sessions.push(stubFromArchiveMeta(meta));
        continue;
      }
      const full = loadedBodies.get(meta.id);
      if (full) sessions.push(full);
    }
    if (activeSessionId && !sessions.some((s) => s.id === activeSessionId)) {
      activeSessionId = sessions[0]?.id ?? null;
    }
    return { sessions, activeSessionId: activeSessionId ?? sessions[0]?.id ?? null };
  } catch (e) {
    // O7: sessiz hata yolu kapandı — hatayı hem kaydet hem gözlemlenebilir log'a yaz.
    lastDbError = e instanceof Error ? e.message : String(e);
    logError('db.load.failed', { error: lastDbError });
    return null;
  }
}

/**
 * Faz 11 (P2-13) — arşiv oturumunun tam gövdesini DB'den yükler.
 * `sessions` satırı yoksa/bozuksa `null` döner (çağıran stub'ı arşivde bırakır).
 */
export async function loadSessionBodyFromDb(
  id: string,
  provided?: SqlDatabase,
): Promise<Session | null> {
  const db = await openDb(provided);
  if (!db) return null;
  try {
    const rows = await db.select<SessionRow[]>('SELECT id, data FROM sessions WHERE id = $1', [id]);
    const row = rows.find((r) => r && r.id === id);
    if (!row) return null;
    return parseSession(row.data);
  } catch (e) {
    lastDbError = errorMessage(e);
    logError('db.load.body.failed', { error: lastDbError, id });
    return null;
  }
}

/** Rust tarafındaki tek-connection transaction ile snapshot'ı yazar. */
async function saveSessionsWithRust(
  bodies: Session[],
  summaries: SessionSummaryPayload[],
  keepIds: string[],
  activeSessionId: string | null,
  deletedIds: string[] = [],
  prune = true,
): Promise<number> {
  const { invoke } = await import('@tauri-apps/api/core');
  let bytes = 0;
  const payload = bodies.map((session) => {
    const data = JSON.stringify(session);
    bytes += data.length;
    return { id: session.id, data };
  });
  await invoke('db_save_sessions', {
    db: DB_URL,
    sessions: payload,
    summaries,
    // Gövdesi bellekten düşmüş (stub) oturumların DB satırına dokunulmaz;
    // prune bu kimlikleri de korur.
    keepIds,
    activeSessionId,
    // Kısmi yazma: `prune=false` → Rust yalnız `deletedIds`'ı siler.
    ...(prune ? {} : { deletedIds, prune: false }),
  });
  return bytes;
}

/**
 * Transaction'sız fallback (yalnızca test/fake veya eski Rust binary için).
 *
 * Önceki uygulama `BEGIN IMMEDIATE`, `INSERT` ve `COMMIT` çağrılarını ayrı
 * `execute` çağrılarına bölüyordu. Plugin bağlantı havuzunda bu çağrılar
 * farklı bağlantılara düşebildiği için transaction açıkta kalıyor ve sonraki
 * yazmalar `database is locked` ile başarısız oluyordu. Bu yol bilinçli olarak
 * transaction kullanmaz; gerçek Tauri binary'sinde Rust command atomik yazma
 * sağlar.
 */
async function saveSessionsWithoutTransaction(
  db: SqlDatabase,
  bodies: Session[],
  summaries: SessionSummaryPayload[],
  activeSessionId: string | null,
  deletedIds: string[] = [],
  keepIds: string[] = [],
  prune = true,
): Promise<void> {
  await db.execute(SESSIONS_TABLE_SQL);
  await db.execute(SESSION_SUMMARIES_TABLE_SQL);
  for (const session of bodies) {
    await db.execute('INSERT OR REPLACE INTO sessions (id, data) VALUES ($1, $2)', [
      session.id,
      JSON.stringify(session),
    ]);
  }
  for (const row of summaries) {
    await db.execute(SUMMARY_UPSERT_SQL, summaryBindValues(row));
  }
  await db.execute('INSERT OR REPLACE INTO sessions (id, data) VALUES ($1, $2)', [
    META_ID,
    JSON.stringify({ activeSessionId }),
  ]);
  if (prune) {
    // Gövde satırları: yazılanlar + bellekten düşmüş stub'lar korunur.
    const keep = [...new Set([...bodies.map((s) => s.id), ...keepIds])];
    if (keep.length > 0) {
      const placeholders = keep.map((_, i) => `$${i + 2}`).join(', ');
      await db.execute(`DELETE FROM sessions WHERE id != $1 AND id NOT IN (${placeholders})`, [
        META_ID,
        ...keep,
      ]);
    } else {
      await db.execute('DELETE FROM sessions WHERE id != $1', [META_ID]);
    }
    // Özet satırları: yalnız bu anlık görüntüdeki oturumlar kalır.
    const summaryIds = summaries.map((s) => s.id);
    if (summaryIds.length > 0) {
      const placeholders = summaryIds.map((_, i) => `$${i + 1}`).join(', ');
      await db.execute(
        `DELETE FROM session_summaries WHERE id NOT IN (${placeholders})`,
        summaryIds,
      );
    } else {
      await db.execute('DELETE FROM session_summaries');
    }
    return;
  }
  for (const id of deletedIds) {
    if (id === META_ID) continue;
    await db.execute('DELETE FROM sessions WHERE id = $1', [id]);
    await db.execute('DELETE FROM session_summaries WHERE id = $1', [id]);
  }
}

/**
 * Session'ları SQLite'a yazar. Başarısızsa `false` döner; localStorage yedeği
 * bu durumda devrede kalır.
 *
 * Tauri'da snapshot tek bir Rust transaction'ında yazılır. Böylece havuzdaki
 * farklı bağlantılara bölünen `BEGIN/COMMIT` çağrıları ortadan kalkar.
 */
export interface PartialSaveOptions {
  /**
   * Yalnız bu oturumlar yazılır ve yalnız `deletedIds` silinir; arşivin
   * geri kalanına dokunulmaz. `undefined` → tam senkron (eski davranış).
   */
  deletedIds?: string[];
  prune?: boolean;
}

export async function saveSessionsToDb(
  sessions: Session[],
  activeSessionId: string | null,
  provided?: SqlDatabase,
  options: PartialSaveOptions = {},
): Promise<boolean> {
  const t0 = perfNow();
  let bytes = 0;
  const db = await openDb(provided);
  if (!db) return false;
  const prune = options.prune !== false;
  const deletedIds = options.deletedIds ?? [];
  // Faz 11 (P2-13): gövdesi bellekten düşmüş arşiv stub'ları DB'ye yazılmaz;
  // özet satırları güncellenir, gövde satırı `keepIds` ile korunur.
  const bodies = sessions.filter((session) => !isSessionStub(session));
  const summaries = sessions.map((session) => summaryPayloadOf(archiveMetaOf(session)));
  const keepIds = sessions.filter((session) => isSessionStub(session)).map((session) => session.id);
  try {
    await withSqlWriteLock(() =>
      retrySqliteBusy(async () => {
        if (!provided && isTauri()) {
          try {
            bytes = await saveSessionsWithRust(
              bodies,
              summaries,
              keepIds,
              activeSessionId,
              deletedIds,
              prune,
            );
            return;
          } catch (error) {
            // Yeni Rust binary'si yoksa eski yazma yoluna düş; kilit hatası
            // ise retry'ye bırakılsın.
            const message = errorMessage(error).toLowerCase();
            if (
              !message.includes('unknown command') &&
              !message.includes('not found') &&
              !message.includes('db_save_sessions')
            ) {
              throw error;
            }
          }
        }
        await saveSessionsWithoutTransaction(
          db,
          bodies,
          summaries,
          activeSessionId,
          deletedIds,
          keepIds,
          prune,
        );
      }),
    );
    lastDbError = null;
    // Faz 0: baseline için DB yazma süresi ve gönderilen bayt (aktifken).
    perfRecordDbSave({ ms: perfNow() - t0, bytes, sessions: bodies.length });
    return true;
  } catch (e) {
    // O7: sessiz hata yolu kapandı — `sqlError()` ile boot uyarısı okunabilir.
    lastDbError = errorMessage(e);
    logError('db.save.failed', { error: lastDbError });
    return false;
  }
}

export interface SessionPersisterOptions {
  /** Yalnız bu oturumların (ve silinenlerin) yazılacağı kısmi yolu kullan. */
  partial?: boolean;
}

/**
 * Streaming sirasinda her token'da DB yazmamak icin gecikmeli yazici.
 * Son cagridan `delayMs` sonra tek yazma yapar.
 *
 * `partial` açıkken yalnız **kirlenen** oturumlar gönderilir: `schedule`
 * çağrıları arasında oturum referansı değişmemişse o oturum atlanır, silinen
 * kimlikler `deletedIds` olarak iletilir. Böylece 200 oturumluk arşivde tek
 * araç sonucu tüm arşivi yeniden yazdırmaz.
 */
export function createSessionPersister(
  save: (sessions: Session[], activeId: string | null, options?: PartialSaveOptions) => void,
  delayMs = 800,
  options: SessionPersisterOptions = {},
): { schedule: (sessions: Session[], activeId: string | null) => void; flush: () => void } {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pending: { sessions: Session[]; activeId: string | null } | null = null;
  /** Son başarıyla yazılmış (veya boot'ta yüklenmiş) oturum referansları. */
  const lastSeen = new Map<string, Session>();
  /** Bir önceki `schedule` çağrısındaki kimlikler (silme tespiti için). */
  let prevIds: Set<string> | null = null;
  /** Temizlemeden önce kısmi yazmada silinmesi gerekenler. */
  let pendingDeleted: string[] = [];
  let dirty = new Set<string>();
  let lastActiveId: string | null = null;
  let syncedOnce = false;

  const flush = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (!pending) return;
    const p = pending;
    pending = null;
    // İlk yazma ya da kısmi mod kapalı: tam senkron (eski davranış).
    if (!options.partial || !syncedOnce) {
      syncedOnce = true;
      lastActiveId = p.activeId;
      lastSeen.clear();
      for (const s of p.sessions) lastSeen.set(s.id, s);
      dirty = new Set();
      pendingDeleted = [];
      prevIds = new Set(p.sessions.map((s) => s.id));
      save(p.sessions, p.activeId);
      return;
    }
    const dirtySet = dirty;
    dirty = new Set();
    const deleted = pendingDeleted;
    pendingDeleted = [];
    const toWrite = p.sessions.filter((s) => dirtySet.has(s.id) || !lastSeen.has(s.id));
    for (const s of toWrite) lastSeen.set(s.id, s);
    for (const id of deleted) lastSeen.delete(id);
    const activeChanged = lastActiveId !== p.activeId;
    lastActiveId = p.activeId;
    // Hiçbir şey değişmediyse yazma (token akışı sırasında sık tetiklenir).
    if (toWrite.length === 0 && deleted.length === 0 && !activeChanged) return;
    save(toWrite, p.activeId, { prune: false, deletedIds: deleted });
  };

  const schedule = (sessions: Session[], activeId: string | null) => {
    const ids = new Set(sessions.map((s) => s.id));
    if (prevIds) {
      for (const id of prevIds) {
        if (!ids.has(id)) {
          pendingDeleted.push(id);
          lastSeen.delete(id);
        }
      }
    }
    prevIds = ids;
    for (const s of sessions) {
      if (lastSeen.get(s.id) !== s) dirty.add(s.id);
    }
    pending = { sessions, activeId };
    if (timer) clearTimeout(timer);
    timer = setTimeout(flush, delayMs);
  };

  return { schedule, flush };
}

export type AuditDecision =
  'allowed-auto' | 'allowed-approval' | 'denied' | 'approved' | 'rejected';

export interface AuditEntry {
  sessionId: string;
  tool: string;
  argsPreview: string;
  decision: AuditDecision;
  result: string;
}

export interface AuditRow extends AuditEntry {
  id: string;
  ts: number;
}

export type UsageStatus = 'ok' | 'error' | 'rate_limited' | 'timeout' | 'cancelled';

/**
 * Kullanım olayı — **tek kaynak** `types/index.ts`. (Burada ikinci bir kopya
 * tutuluyordu; `agentId` alanı eklenirken ikisi ayrıştı ve SELECT eşlemesi
 * derlenmedi. Artık paylaşılan tip yeniden dışa aktarılır.)
 */
export type { UsageEvent } from '../types';
/** Ateşle-bırak yazım (akışı durdurmaz; hata false döner). */
export async function appendAudit(e: AuditEntry, provided?: SqlDatabase): Promise<boolean> {
  const id = `audit-${secureRandomId()}`;
  // L6/L7: denetim kaydı kalıcı bir log'dur — araç argümanları/sonuçları
  // API anahtarı veya token içerebilir (ör. MCP env). Yazmadan önce redakte et.
  const argsPreview = redact(e.argsPreview) as string;
  const result = redact(e.result) as string;
  try {
    await executeSqlWrite(
      (db) =>
        db.execute(
          'INSERT INTO audit_log (id, ts, session_id, tool, args_preview, decision, result) VALUES ($1, $2, $3, $4, $5, $6, $7)',
          [id, Date.now(), e.sessionId, e.tool, argsPreview, e.decision, result],
        ),
      provided,
    );
    return true;
  } catch {
    return false;
  }
}

/** Denetim kayıtlarını en yeniden eskiye okur (Faz 6). */
export async function readAuditLog(
  sessionId: string,
  limit = 20,
  provided?: SqlDatabase,
): Promise<AuditRow[]> {
  const db = await openDb(provided);
  if (!db) return [];
  try {
    const rows = await db.select<Array<Record<string, unknown>>>(
      'SELECT id, ts, session_id, tool, args_preview, decision, result FROM audit_log WHERE session_id = $1 ORDER BY ts DESC LIMIT $2',
      [sessionId, Math.min(Math.max(limit, 1), 100)],
    );
    return rows.map((r) => ({
      id: String(r.id),
      ts: Number(r.ts),
      sessionId: String(r.session_id),
      tool: String(r.tool),
      argsPreview: String(r.args_preview),
      decision: String(r.decision) as AuditDecision,
      result: String(r.result),
    }));
  } catch (e) {
    lastDbError = e instanceof Error ? e.message : String(e);
    return [];
  }
}

/** SQLite satırı → `UsageEvent`. Üç okuma yolu da bu tek eşlemeyi kullanır. */
function rowToUsageEvent(r: Record<string, unknown>): UsageEvent {
  return {
    id: String(r.id),
    ts: Number(r.ts),
    sessionId: String(r.session_id),
    provider: String(r.provider),
    model: String(r.model),
    inputTokens: Number(r.input_tokens),
    outputTokens: Number(r.output_tokens),
    reasoningTokens: Number(r.reasoning_tokens),
    cacheReadTokens: Number(r.cache_read_tokens),
    cacheWriteTokens: Number(r.cache_write_tokens),
    latencyMs: Number(r.latency_ms),
    ttftMs: Number(r.ttft_ms),
    status: String(r.status) as UsageStatus,
    ...(r.project !== null && r.project !== undefined ? { project: String(r.project) } : {}),
    costUsd: Number(r.cost_usd),
    estimated: Number(r.estimated),
    toolName: String(r.tool_name),
    toolMs: Number(r.tool_ms),
    // C4: `agent_id` kolonu eklenmeden önceki kayıtlarda alan yok → `lead`.
    ...(r.agent_id !== null && r.agent_id !== undefined ? { agentId: String(r.agent_id) } : {}),
  };
}

export async function readUsageLog(
  sessionId: string,
  limit = 20,
  provided?: SqlDatabase,
): Promise<UsageEvent[]> {
  const db = await openDb(provided);
  if (!db) return [];
  try {
    const rows = await db.select<Array<Record<string, unknown>>>(
      'SELECT id, ts, session_id, provider, model, project, input_tokens, output_tokens, reasoning_tokens, cache_read_tokens, cache_write_tokens, latency_ms, ttft_ms, status, cost_usd, estimated, tool_name, tool_ms, agent_id FROM usage_events WHERE session_id = $1 ORDER BY ts DESC LIMIT $2',
      [sessionId, Math.min(Math.max(limit, 1), 100)],
    );
    return rows.map(rowToUsageEvent);
  } catch (e) {
    lastDbError = e instanceof Error ? e.message : String(e);
    return [];
  }
}

export async function appendUsageEvent(
  event: UsageEvent,
  provided?: SqlDatabase,
): Promise<boolean> {
  try {
    await executeSqlWrite(
      (db) =>
        db.execute(
          'INSERT INTO usage_events (id, ts, session_id, provider, model, project, input_tokens, output_tokens, reasoning_tokens, cache_read_tokens, cache_write_tokens, latency_ms, ttft_ms, status, cost_usd, estimated, tool_name, tool_ms, agent_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)',
          [
            event.id,
            event.ts,
            event.sessionId,
            event.provider,
            event.model,
            event.project ?? null,
            event.inputTokens,
            event.outputTokens,
            event.reasoningTokens,
            event.cacheReadTokens,
            event.cacheWriteTokens,
            event.latencyMs,
            event.ttftMs,
            event.status,
            event.costUsd,
            event.estimated,
            event.toolName ?? null,
            event.toolMs,
            event.agentId ?? 'lead',
          ],
        ),
      provided,
    );
    return true;
  } catch {
    return false;
  }
}

export async function readAllUsageEvents(provided?: SqlDatabase): Promise<UsageEvent[]> {
  const db = await openDb(provided);
  if (!db) return [];
  try {
    const rows = await db.select<Array<Record<string, unknown>>>(
      'SELECT * FROM usage_events ORDER BY ts DESC LIMIT 1000',
    );
    return rows.map(rowToUsageEvent);
  } catch (e) {
    lastDbError = e instanceof Error ? e.message : String(e);
    return [];
  }
}

export async function deleteUsageEvent(eventId: string, provided?: SqlDatabase): Promise<boolean> {
  try {
    await executeSqlWrite(
      (db) => db.execute('DELETE FROM usage_events WHERE id = $1', [eventId]),
      provided,
    );
    return true;
  } catch {
    return false;
  }
}

/**
 * `usage_events` / `audit_log` retansiyonu: bu yaştan eski satırlar silinir.
 *
 * Bu iki tabloya her API adımı ve her araç kararı bir satır ekliyor; hiçbir
 * budama olmadığı için SQLite dosyası ve `ORDER BY ts DESC LIMIT` taramaları
 * sonsuza kadar büyüyordu. Retansiyon boot'ta **bir kez** çalışır (açılış
 * yolunu bloklamaması için `retentionSwept` bayrağıyla ve sessizce).
 */
export const RETENTION_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;
let retentionSwept = false;

/** Yalnız test için: süpürme bayrağını sıfırlar. */
export function resetRetentionSweep(): void {
  retentionSwept = false;
}

export async function pruneOldRecords(
  days = RETENTION_DAYS,
  provided?: SqlDatabase,
): Promise<{ usage: number; audit: number }> {
  const cutoff = Date.now() - days * DAY_MS;
  let usage = 0;
  let audit = 0;
  const db = await openDb(provided);
  if (!db) return { usage, audit };
  try {
    // `execute` dönüş tipi `unknown` (plugin-sql satır etkisi döndürür).
    const affected = (r: unknown): number =>
      typeof r === 'object' && r !== null && 'rowsAffected' in r
        ? Number((r as { rowsAffected?: unknown }).rowsAffected ?? 0) || 0
        : 0;
    usage = affected(await db.execute('DELETE FROM usage_events WHERE ts < $1', [cutoff]));
    audit = affected(await db.execute('DELETE FROM audit_log WHERE ts < $1', [cutoff]));
  } catch (e) {
    lastDbError = errorMessage(e);
    logError('db.retention.failed', { error: lastDbError });
  }
  return { usage, audit };
}

/**
 * Boot'ta bir kez çalışan retansiyon süpürmesi (arkada, sessizce).
 * Çağıran hata yutmaz; burada hiçbir şey throw etmez.
 */
export async function sweepRetentionOnce(provided?: SqlDatabase): Promise<void> {
  if (retentionSwept) return;
  retentionSwept = true;
  try {
    const res = await pruneOldRecords(RETENTION_DAYS, provided);
    if (res.usage > 0 || res.audit > 0) {
      logInfo('db.retention.pruned', { usage: res.usage, audit: res.audit });
    }
  } catch {
    // Retansiyon asla açılışı bozmasın.
  }
}

export async function readUsageEvents(provided?: SqlDatabase): Promise<UsageEvent[]> {
  const db = await openDb(provided);
  if (!db) return [];
  try {
    const rows = await db.select<Array<Record<string, unknown>>>(
      'SELECT * FROM usage_events ORDER BY ts DESC LIMIT 10000',
    );
    return rows.map(rowToUsageEvent);
  } catch (e) {
    lastDbError = e instanceof Error ? e.message : String(e);
    return [];
  }
}
