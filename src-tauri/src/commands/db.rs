//! SQLite oturum snapshot'ı için atomik yazma komutu.
//!
//! `tauri-plugin-sql` bağlantı havuzu kullanır. Frontend'de ayrı `execute`
//! çağrılarıyla `BEGIN`/`COMMIT` göndermek transaction'ın farklı bağlantılara
//! dağılmasına ve kilitli bağlantının havuzda kalmasına yol açıyordu. Bu komut
//! plugin'in aynı SQLite havuzundan tek bir bağlantı üzerinde transaction
//! açar; tüm snapshot yazımı atomik olur.

use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;
use tauri::State;
use tauri_plugin_sql::{DbInstances, DbPool};

const META_ID: &str = "__meta__";

const SESSION_SUMMARIES_DDL: &str = "CREATE TABLE IF NOT EXISTS session_summaries (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0, deleted_at INTEGER, workspace TEXT NOT NULL DEFAULT '', provider TEXT NOT NULL DEFAULT '', model TEXT NOT NULL DEFAULT '', agent_mode TEXT, message_count INTEGER NOT NULL DEFAULT 0, preview TEXT NOT NULL DEFAULT '');";

#[derive(Debug, Deserialize)]
pub struct SessionRow {
    pub id: String,
    pub data: String,
}

/// Faz 11 (P2-13) — hafif oturum özeti satırı (JS `session_summaries` yazımı).
#[derive(Debug, Deserialize, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SessionSummaryRow {
    pub id: String,
    pub name: String,
    pub created_at: i64,
    pub updated_at: i64,
    pub deleted_at: Option<i64>,
    pub workspace: String,
    pub provider: String,
    pub model: String,
    pub agent_mode: Option<String>,
    pub message_count: i64,
    pub preview: String,
}

/// Snapshot yazımının transaction kısmı (testte doğrudan da çağrılabilir).
///
/// - `sessions`: tam gövdesi yazılacak oturumlar (stub'lar JS'te süzülür).
/// - `summaries`: tüm oturumların özet satırları (boot'un tek okuma kaynağı).
/// - `keep_ids`: gövdesi bellekten düşmüş stub'lar — `prune` bu satırları silmez.
/// - `deleted_ids`: kısmi yazmada açıkça silinecek oturumlar.
/// - `prune`: true ise listede/keep_ids'te olmayan tüm satırlar silinir.
#[allow(clippy::too_many_arguments)]
async fn save_sessions(
    pool: &SqlitePool,
    sessions: &[SessionRow],
    summaries: &[SessionSummaryRow],
    active_session_id: Option<&str>,
    deleted_ids: &[String],
    keep_ids: &[String],
    prune: bool,
) -> Result<(), String> {
    let mut tx = pool
        .begin()
        .await
        .map_err(|e| format!("veritabanı transaction'ı başlatılamadı: {e}"))?;

    // SQLx'in varsayılan busy timeout'u 5 saniyedir. Uygulama içi yazmalar
    // FIFO kuyruğunda olduğundan aynı süre korunur; kalıcı bir dış kilitte
    // agent akışı sonsuza kadar beklemez.
    sqlx::query("PRAGMA busy_timeout = 5000")
        .execute(&mut *tx)
        .await
        .map_err(|e| format!("busy timeout ayarlanamadı: {e}"))?;

    // Özet tablosu `db.ts` açılışında da oluşturulur; burada da güvenceye alınır
    // (eski binary/DB yoluyla açılmış veritabanında komut tek başına çalışsın).
    sqlx::query(SESSION_SUMMARIES_DDL)
        .execute(&mut *tx)
        .await
        .map_err(|e| format!("session_summaries tablosu oluşturulamadı: {e}"))?;

    for row in sessions {
        sqlx::query("INSERT OR REPLACE INTO sessions (id, data) VALUES (?, ?)")
            .bind(&row.id)
            .bind(&row.data)
            .execute(&mut *tx)
            .await
            .map_err(|e| format!("oturum yazılamadı ({}): {e}", row.id))?;
    }

    for row in summaries {
        sqlx::query(
            "INSERT OR REPLACE INTO session_summaries (id, name, created_at, updated_at, deleted_at, workspace, provider, model, agent_mode, message_count, preview) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .bind(&row.id)
        .bind(&row.name)
        .bind(row.created_at)
        .bind(row.updated_at)
        .bind(row.deleted_at)
        .bind(&row.workspace)
        .bind(&row.provider)
        .bind(&row.model)
        .bind(&row.agent_mode)
        .bind(row.message_count)
        .bind(&row.preview)
        .execute(&mut *tx)
        .await
        .map_err(|e| format!("oturum özeti yazılamadı ({}): {e}", row.id))?;
    }

    let meta = serde_json::json!({ "activeSessionId": active_session_id }).to_string();
    sqlx::query("INSERT OR REPLACE INTO sessions (id, data) VALUES (?, ?)")
        .bind(META_ID)
        .bind(meta)
        .execute(&mut *tx)
        .await
        .map_err(|e| format!("aktif oturum meta verisi yazılamadı: {e}"))?;

    // Silme: yalnız gerçekten silinen oturumlar (kullanıcı isteği ya da
    // `prune` ile tam senkron). Kısmi yazmalarda `DELETE … NOT IN` tam arşiv
    // taraması yapıp `sessions` yazımının maliyetini O(toplam) kılıyordu.
    if prune {
        // Tam senkron: yazılan gövde satırları + korunan stub'lar dışındakiler silinir.
        let mut delete_sql = String::from("DELETE FROM sessions WHERE id != ?");
        let mut delete_values: Vec<String> = vec![META_ID.to_string()];
        for row in sessions {
            delete_sql.push_str(" AND id != ?");
            delete_values.push(row.id.clone());
        }
        for id in keep_ids {
            delete_sql.push_str(" AND id != ?");
            delete_values.push(id.clone());
        }
        let mut delete_query = sqlx::query(&delete_sql);
        for value in &delete_values {
            delete_query = delete_query.bind(value);
        }
        delete_query
            .execute(&mut *tx)
            .await
            .map_err(|e| format!("eski oturumlar temizlenemedi: {e}"))?;

        if summaries.is_empty() {
            sqlx::query("DELETE FROM session_summaries")
                .execute(&mut *tx)
                .await
                .map_err(|e| format!("eski oturum özetleri temizlenemedi: {e}"))?;
        } else {
            let mut summary_sql = String::from("DELETE FROM session_summaries WHERE id NOT IN (");
            for i in 0..summaries.len() {
                if i > 0 {
                    summary_sql.push_str(", ");
                }
                summary_sql.push('?');
            }
            summary_sql.push(')');
            let mut summary_query = sqlx::query(&summary_sql);
            for row in summaries {
                summary_query = summary_query.bind(&row.id);
            }
            summary_query
                .execute(&mut *tx)
                .await
                .map_err(|e| format!("eski oturum özetleri temizlenemedi: {e}"))?;
        }
    } else if !deleted_ids.is_empty() {
        for id in deleted_ids {
            if id == META_ID {
                continue;
            }
            sqlx::query("DELETE FROM sessions WHERE id = ?")
                .bind(id)
                .execute(&mut *tx)
                .await
                .map_err(|e| format!("oturum silinemedi ({id}): {e}"))?;
            sqlx::query("DELETE FROM session_summaries WHERE id = ?")
                .bind(id)
                .execute(&mut *tx)
                .await
                .map_err(|e| format!("oturum özeti silinemedi ({id}): {e}"))?;
        }
    }

    tx.commit()
        .await
        .map_err(|e| format!("veritabanı transaction'ı kapatılamadı: {e}"))
}

/// Oturum snapshot'ını tek transaction'da yazar.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn db_save_sessions(
    db_instances: State<'_, DbInstances>,
    db: String,
    sessions: Vec<SessionRow>,
    summaries: Option<Vec<SessionSummaryRow>>,
    keep_ids: Option<Vec<String>>,
    active_session_id: Option<String>,
    deleted_ids: Option<Vec<String>>,
    prune: Option<bool>,
) -> Result<(), String> {
    let instances = db_instances.0.read().await;
    let pool = instances
        .get(&db)
        .ok_or_else(|| format!("veritabanı yüklenmedi: {db}"))?;

    let pool = match pool {
        DbPool::Sqlite(pool) => pool,
        #[allow(unreachable_patterns)]
        _ => return Err("bu komut yalnızca SQLite veritabanı için kullanılabilir".to_string()),
    };

    // Geriye dönük uyum: `prune` verilmezse eski tam senkron davranışı korunur.
    let prune = prune.unwrap_or(true);
    save_sessions(
        pool,
        &sessions,
        summaries.as_deref().unwrap_or(&[]),
        active_session_id.as_deref(),
        deleted_ids.as_deref().unwrap_or(&[]),
        keep_ids.as_deref().unwrap_or(&[]),
        prune,
    )
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use sqlx::sqlite::SqlitePoolOptions;

    fn summary(id: &str, deleted: bool) -> SessionSummaryRow {
        SessionSummaryRow {
            id: id.to_string(),
            name: id.to_string(),
            created_at: 1,
            updated_at: 1,
            deleted_at: if deleted { Some(2) } else { None },
            workspace: String::new(),
            provider: "anthropic".to_string(),
            model: "m".to_string(),
            agent_mode: None,
            message_count: 1,
            preview: "p".to_string(),
        }
    }

    #[tokio::test]
    async fn snapshot_atomik_olarak_yazilir_ve_eski_satirlar_silinir() {
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .expect("sqlite pool");
        sqlx::query("CREATE TABLE sessions (id TEXT PRIMARY KEY, data TEXT NOT NULL);")
            .execute(&pool)
            .await
            .expect("schema");

        let rows = vec![
            SessionRow {
                id: "s1".to_string(),
                data: "{\"id\":\"s1\"}".to_string(),
            },
            SessionRow {
                id: "s2".to_string(),
                data: "{\"id\":\"s2\"}".to_string(),
            },
        ];
        let summaries = vec![summary("s1", false), summary("s2", false)];
        save_sessions(&pool, &rows, &summaries, Some("s2"), &[], &[], true)
            .await
            .expect("snapshot");

        let ids: Vec<String> = sqlx::query_scalar("SELECT id FROM sessions ORDER BY id")
            .fetch_all(&pool)
            .await
            .expect("ids");
        assert_eq!(ids, vec!["__meta__", "s1", "s2"]);
        let summary_ids: Vec<String> =
            sqlx::query_scalar("SELECT id FROM session_summaries ORDER BY id")
                .fetch_all(&pool)
                .await
                .expect("summary ids");
        assert_eq!(summary_ids, vec!["s1", "s2"]);

        let meta: String = sqlx::query_scalar("SELECT data FROM sessions WHERE id = '__meta__'")
            .fetch_one(&pool)
            .await
            .expect("meta");
        assert!(meta.contains("s2"));

        // Eski satırlar aynı transaction'da temizlenir (özetler dahil).
        save_sessions(
            &pool,
            &rows[..1],
            &summaries[..1],
            Some("s1"),
            &[],
            &[],
            true,
        )
        .await
        .expect("second snapshot");
        let ids: Vec<String> = sqlx::query_scalar("SELECT id FROM sessions ORDER BY id")
            .fetch_all(&pool)
            .await
            .expect("ids");
        assert_eq!(ids, vec!["__meta__", "s1"]);
        let summary_ids: Vec<String> =
            sqlx::query_scalar("SELECT id FROM session_summaries ORDER BY id")
                .fetch_all(&pool)
                .await
                .expect("summary ids");
        assert_eq!(summary_ids, vec!["s1"]);
    }

    /// Kısmi yazma: yalnız verilen satırlar yazılır, yalnız `deleted_ids`
    /// silinir; listede olmayan diğer oturumlar korunur.
    #[tokio::test]
    async fn kismi_yazma_diger_oturumlari_silmez() {
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .expect("sqlite pool");
        sqlx::query("CREATE TABLE sessions (id TEXT PRIMARY KEY, data TEXT NOT NULL);")
            .execute(&pool)
            .await
            .expect("schema");

        let rows = vec![
            SessionRow {
                id: "s1".to_string(),
                data: "{\"id\":\"s1\",\"v\":1}".to_string(),
            },
            SessionRow {
                id: "s2".to_string(),
                data: "{\"id\":\"s2\"}".to_string(),
            },
        ];
        let summaries = vec![summary("s1", false), summary("s2", false)];
        save_sessions(&pool, &rows, &summaries, Some("s2"), &[], &[], true)
            .await
            .expect("full snapshot");

        // Yalnız s1 güncellendi; s2 listeye girmese de silinmemeli.
        let updated = vec![SessionRow {
            id: "s1".to_string(),
            data: "{\"id\":\"s1\",\"v\":2}".to_string(),
        }];
        save_sessions(
            &pool,
            &updated,
            &summaries[..1],
            Some("s2"),
            &[],
            &[],
            false,
        )
        .await
        .expect("partial write");

        let ids: Vec<String> = sqlx::query_scalar("SELECT id FROM sessions ORDER BY id")
            .fetch_all(&pool)
            .await
            .expect("ids");
        assert_eq!(ids, vec!["__meta__", "s1", "s2"], "s2 korunmalı");

        let data: String = sqlx::query_scalar("SELECT data FROM sessions WHERE id = 's1'")
            .fetch_one(&pool)
            .await
            .expect("s1");
        assert!(data.contains("\"v\":2"));

        // Şimdi s2'yi açıkça sil → yalnız o gider (gövde + özet).
        save_sessions(
            &pool,
            &updated,
            &summaries[..1],
            Some("s2"),
            &["s2".to_string()],
            &[],
            false,
        )
        .await
        .expect("explicit delete");
        let ids: Vec<String> = sqlx::query_scalar("SELECT id FROM sessions ORDER BY id")
            .fetch_all(&pool)
            .await
            .expect("ids");
        assert_eq!(ids, vec!["__meta__", "s1"]);
        let summary_ids: Vec<String> =
            sqlx::query_scalar("SELECT id FROM session_summaries ORDER BY id")
                .fetch_all(&pool)
                .await
                .expect("summary ids");
        assert_eq!(summary_ids, vec!["s1"]);
    }

    /// Faz 11 (P2-13): prune sırasında `keep_ids` gövde satırını korur;
    /// stub'ların özetleri güncellenir ama gövde JSON'una dokunulmaz.
    #[tokio::test]
    async fn keep_ids_govde_satirini_korur_ozet_guncellenir() {
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .expect("sqlite pool");
        sqlx::query("CREATE TABLE sessions (id TEXT PRIMARY KEY, data TEXT NOT NULL);")
            .execute(&pool)
            .await
            .expect("schema");

        let full = vec![SessionRow {
            id: "arch".to_string(),
            data: "{\"id\":\"arch\",\"messages\":[1,2,3]}".to_string(),
        }];
        save_sessions(
            &pool,
            &full,
            &[summary("arch", false)],
            Some("arch"),
            &[],
            &[],
            true,
        )
        .await
        .expect("full");

        // Stub: gövde gönderilmez, keep_ids ile korunur; özet arşivli olur.
        save_sessions(
            &pool,
            &[],
            &[summary("arch", true)],
            Some("arch"),
            &[],
            &["arch".to_string()],
            true,
        )
        .await
        .expect("stub save");

        let data: String = sqlx::query_scalar("SELECT data FROM sessions WHERE id = 'arch'")
            .fetch_one(&pool)
            .await
            .expect("body korunmalı");
        assert!(data.contains("[1,2,3]"));

        let deleted: Option<i64> =
            sqlx::query_scalar("SELECT deleted_at FROM session_summaries WHERE id = 'arch'")
                .fetch_one(&pool)
                .await
                .expect("summary");
        assert_eq!(deleted, Some(2));
    }
}
