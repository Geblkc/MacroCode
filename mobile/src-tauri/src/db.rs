//! Cihaz-içi SQLite deposu (oturumlar + ayarlar).
//!
//! Tüm veri uygulamanın özel veri dizinindeki `macrocode.db` dosyasındadır;
//! hesap, bulut veya ağ senkronizasyonu yoktur. Şema sürümü `PRAGMA user_version`
//! ile izlenir ve açılışta ileriye doğru taşınır.

use std::fs;
use std::path::PathBuf;

use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

const SCHEMA_VERSION: i64 = 1;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MessageRecord {
    pub id: String,
    pub role: String,
    pub content: String,
    pub timestamp: i64,
    #[serde(default)]
    pub provider: Option<String>,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub reasoning: Option<String>,
    #[serde(default)]
    pub error: Option<String>,
    #[serde(default)]
    pub aborted: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SessionRecord {
    pub id: String,
    pub name: String,
    pub created_at: i64,
    pub updated_at: i64,
    pub provider: String,
    pub model: String,
    pub system_prompt: String,
    pub messages: Vec<MessageRecord>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub schema_version: i64,
    pub sessions: Vec<SessionRecord>,
    /// Ayarların JSON gövdesi (yalnızca hassas olmayan alanlar; anahtarlar burada yok).
    pub settings: Option<String>,
    /// Son açık oturum kimliği.
    pub active_session: Option<String>,
}

fn db_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("app_data_dir: {e}"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("create dir: {e}"))?;
    Ok(dir.join("macrocode.db"))
}

fn open_at(path: &PathBuf) -> Result<Connection, String> {
    let conn = Connection::open(path).map_err(|e| format!("open db: {e}"))?;
    conn.pragma_update(None, "journal_mode", "WAL")
        .map_err(|e| format!("wal: {e}"))?;
    conn.pragma_update(None, "foreign_keys", "ON")
        .map_err(|e| format!("fk: {e}"))?;
    migrate(&conn)?;
    Ok(conn)
}

fn migrate(conn: &Connection) -> Result<(), String> {
    let version: i64 = conn
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .map_err(|e| format!("user_version: {e}"))?;
    if version >= SCHEMA_VERSION {
        return Ok(());
    }
    conn.execute_batch(
        "BEGIN;
         CREATE TABLE IF NOT EXISTS settings (
           key TEXT PRIMARY KEY,
           value TEXT NOT NULL
         );
         CREATE TABLE IF NOT EXISTS sessions (
           id TEXT PRIMARY KEY,
           name TEXT NOT NULL,
           created_at INTEGER NOT NULL,
           updated_at INTEGER NOT NULL,
           provider TEXT NOT NULL,
           model TEXT NOT NULL,
           system_prompt TEXT NOT NULL
         );
         CREATE TABLE IF NOT EXISTS messages (
           id TEXT PRIMARY KEY,
           session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
           position INTEGER NOT NULL,
           role TEXT NOT NULL,
           content TEXT NOT NULL,
           timestamp INTEGER NOT NULL,
           provider TEXT,
           model TEXT,
           reasoning TEXT,
           error TEXT,
           aborted INTEGER
         );
         CREATE INDEX IF NOT EXISTS idx_messages_session ON messages(session_id, position);
         COMMIT;",
    )
    .map_err(|e| format!("migrate: {e}"))?;
    conn.pragma_update(None, "user_version", SCHEMA_VERSION)
        .map_err(|e| format!("set user_version: {e}"))?;
    Ok(())
}

fn load(conn: &Connection) -> Result<Snapshot, String> {
    let mut session_stmt = conn
        .prepare(
            "SELECT id, name, created_at, updated_at, provider, model, system_prompt
             FROM sessions ORDER BY updated_at DESC",
        )
        .map_err(|e| e.to_string())?;
    let mut sessions: Vec<SessionRecord> = session_stmt
        .query_map([], |row| {
            Ok(SessionRecord {
                id: row.get(0)?,
                name: row.get(1)?,
                created_at: row.get(2)?,
                updated_at: row.get(3)?,
                provider: row.get(4)?,
                model: row.get(5)?,
                system_prompt: row.get(6)?,
                messages: Vec::new(),
            })
        })
        .map_err(|e| e.to_string())?
        .collect::<Result<_, _>>()
        .map_err(|e| e.to_string())?;

    let mut msg_stmt = conn
        .prepare(
            "SELECT id, role, content, timestamp, provider, model, reasoning, error, aborted
             FROM messages WHERE session_id = ?1 ORDER BY position ASC",
        )
        .map_err(|e| e.to_string())?;
    for session in &mut sessions {
        let rows = msg_stmt
            .query_map([&session.id], |row| {
                Ok(MessageRecord {
                    id: row.get(0)?,
                    role: row.get(1)?,
                    content: row.get(2)?,
                    timestamp: row.get(3)?,
                    provider: row.get(4)?,
                    model: row.get(5)?,
                    reasoning: row.get(6)?,
                    error: row.get(7)?,
                    aborted: row.get::<_, Option<i64>>(8)?.map(|v| v != 0),
                })
            })
            .map_err(|e| e.to_string())?;
        session.messages = rows
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
    }

    let settings = conn
        .query_row("SELECT value FROM settings WHERE key = 'app'", [], |row| {
            row.get::<_, String>(0)
        })
        .ok();

    let active_session = conn
        .query_row(
            "SELECT value FROM settings WHERE key = 'active_session'",
            [],
            |row| row.get::<_, String>(0),
        )
        .ok();

    Ok(Snapshot {
        schema_version: SCHEMA_VERSION,
        sessions,
        settings,
        active_session,
    })
}

fn save_sessions(
    conn: &mut Connection,
    sessions: &[SessionRecord],
    active_session: Option<&str>,
) -> Result<(), String> {
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    {
        // Silinen oturumları kaldır (mesajlar FK CASCADE ile gider)
        tx.execute("DELETE FROM messages", [])
            .map_err(|e| e.to_string())?;
        tx.execute("DELETE FROM sessions", [])
            .map_err(|e| e.to_string())?;
        let mut insert_session = tx
            .prepare(
                "INSERT INTO sessions
                 (id, name, created_at, updated_at, provider, model, system_prompt)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            )
            .map_err(|e| e.to_string())?;
        let mut insert_msg = tx
            .prepare(
                "INSERT INTO messages
                 (id, session_id, position, role, content, timestamp, provider, model, reasoning, error, aborted)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
            )
            .map_err(|e| e.to_string())?;
        for session in sessions {
            insert_session
                .execute(params![
                    session.id,
                    session.name,
                    session.created_at,
                    session.updated_at,
                    session.provider,
                    session.model,
                    session.system_prompt,
                ])
                .map_err(|e| e.to_string())?;
            for (index, msg) in session.messages.iter().enumerate() {
                insert_msg
                    .execute(params![
                        msg.id,
                        session.id,
                        index as i64,
                        msg.role,
                        msg.content,
                        msg.timestamp,
                        msg.provider,
                        msg.model,
                        msg.reasoning,
                        msg.error,
                        msg.aborted.map(|v| if v { 1i64 } else { 0i64 }),
                    ])
                    .map_err(|e| e.to_string())?;
            }
        }
        match active_session {
            Some(id) => {
                tx.execute(
                    "INSERT INTO settings (key, value) VALUES ('active_session', ?1)
                     ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                    params![id],
                )
                .map_err(|e| e.to_string())?;
            }
            None => {
                tx.execute("DELETE FROM settings WHERE key = 'active_session'", [])
                    .map_err(|e| e.to_string())?;
            }
        }
    }
    tx.commit().map_err(|e| e.to_string())
}

fn save_settings(conn: &Connection, json: &str) -> Result<(), String> {
    conn.execute(
        "INSERT INTO settings (key, value) VALUES ('app', ?1)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![json],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

fn clear_all(conn: &Connection) -> Result<(), String> {
    conn.execute_batch("DELETE FROM messages; DELETE FROM sessions; DELETE FROM settings;")
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn db_load(app: AppHandle) -> Result<Snapshot, String> {
    let path = db_path(&app)?;
    let conn = open_at(&path)?;
    load(&conn)
}

#[tauri::command]
pub fn db_save_sessions(
    app: AppHandle,
    sessions: Vec<SessionRecord>,
    active_id: Option<String>,
) -> Result<(), String> {
    let path = db_path(&app)?;
    let mut conn = open_at(&path)?;
    save_sessions(&mut conn, &sessions, active_id.as_deref())
}

#[tauri::command]
pub fn db_save_settings(app: AppHandle, settings: String) -> Result<(), String> {
    let path = db_path(&app)?;
    let conn = open_at(&path)?;
    save_settings(&conn, &settings)
}

#[tauri::command]
pub fn db_clear_all(app: AppHandle) -> Result<(), String> {
    let path = db_path(&app)?;
    let conn = open_at(&path)?;
    clear_all(&conn)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn memory() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.pragma_update(None, "foreign_keys", "ON").unwrap();
        migrate(&conn).unwrap();
        conn
    }

    fn sample() -> Vec<SessionRecord> {
        vec![SessionRecord {
            id: "s1".into(),
            name: "Test".into(),
            created_at: 1,
            updated_at: 2,
            provider: "openai".into(),
            model: "gpt".into(),
            system_prompt: "sys".into(),
            messages: vec![
                MessageRecord {
                    id: "m1".into(),
                    role: "user".into(),
                    content: "merhaba".into(),
                    timestamp: 10,
                    provider: None,
                    model: None,
                    reasoning: None,
                    error: None,
                    aborted: None,
                },
                MessageRecord {
                    id: "m2".into(),
                    role: "assistant".into(),
                    content: "selam".into(),
                    timestamp: 11,
                    provider: Some("openai".into()),
                    model: Some("gpt".into()),
                    reasoning: Some("düşünme".into()),
                    error: None,
                    aborted: Some(false),
                },
            ],
        }]
    }

    #[test]
    fn roundtrip_sessions_and_settings() {
        let mut conn = memory();
        save_sessions(&mut conn, &sample(), Some("s1")).unwrap();
        save_settings(&conn, r#"{"theme":"dark"}"#).unwrap();
        let snap = load(&conn).unwrap();
        assert_eq!(snap.schema_version, SCHEMA_VERSION);
        assert_eq!(snap.sessions.len(), 1);
        assert_eq!(snap.sessions[0].messages.len(), 2);
        assert_eq!(
            snap.sessions[0].messages[1].reasoning.as_deref(),
            Some("düşünme")
        );
        assert_eq!(snap.sessions[0].messages[1].aborted, Some(false));
        assert_eq!(snap.settings.as_deref(), Some(r#"{"theme":"dark"}"#));
        assert_eq!(snap.active_session.as_deref(), Some("s1"));
    }

    #[test]
    fn snapshot_replace_removes_deleted() {
        let mut conn = memory();
        save_sessions(&mut conn, &sample(), Some("s1")).unwrap();
        save_sessions(&mut conn, &[], None).unwrap();
        let snap = load(&conn).unwrap();
        assert!(snap.sessions.is_empty());
        let msg_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM messages", [], |r| r.get(0))
            .unwrap();
        assert_eq!(msg_count, 0);
    }

    #[test]
    fn clear_all_empties_everything() {
        let mut conn = memory();
        save_sessions(&mut conn, &sample(), Some("s1")).unwrap();
        save_settings(&conn, "{}").unwrap();
        clear_all(&conn).unwrap();
        let snap = load(&conn).unwrap();
        assert!(snap.sessions.is_empty());
        assert!(snap.settings.is_none());
    }

    #[test]
    fn migrate_is_idempotent() {
        let conn = memory();
        migrate(&conn).unwrap();
        migrate(&conn).unwrap();
        let version: i64 = conn
            .pragma_query_value(None, "user_version", |r| r.get(0))
            .unwrap();
        assert_eq!(version, SCHEMA_VERSION);
    }
}
