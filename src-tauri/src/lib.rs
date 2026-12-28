mod commands;

use std::time::Duration;
use tauri::Manager;

use commands::{
    apply_patch, create_snapshot, db_save_sessions, delete_api_key, delete_snapshot, exec_cancel,
    exec_cmd, exec_cmd_stream, get_api_key, get_app_paths, git_branches, git_commit, git_detect,
    git_diff, git_discard, git_fetch, git_init, git_log, git_pull, git_push, git_remotes, git_show,
    git_stage, git_status, git_switch, git_team_commit, git_team_merge, git_team_merge_preview,
    git_team_worktree_add, git_team_worktree_list, git_team_worktree_remove, git_unstage,
    glob_files, grep_files, has_any_key, image_delete, image_get, image_put, key_hint, key_status,
    list_dir, list_snapshots, list_tree, lsp_definition, lsp_diagnostics, lsp_hover,
    lsp_references, lsp_status, lsp_stop, mcp_kill, mcp_read, mcp_spawn, mcp_write, memory_append,
    memory_read, memory_report, migrate_tool_outputs, proxy_abort, proxy_fetch, read_file,
    read_file_full, read_files_batch, repo_team_defs, restore_snapshot, set_api_key, skills_list,
    store_tool_output, stream_anthropic, undo_patch, update_support, window_is_fullscreen,
    window_set_fullscreen, write_file, ExecState, LspState, McpState, ProxyState,
};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(McpState::default())
        .manage(ProxyState::default())
        .manage(ExecState::default())
        .manage(LspState::default())
        .plugin(tauri_plugin_store::Builder::default().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations(
                    "sqlite:sessions.db",
                    vec![
                        tauri_plugin_sql::Migration {
                            version: 1,
                            description: "create sessions table",
                            sql: "CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, data TEXT NOT NULL);",
                            kind: tauri_plugin_sql::MigrationKind::Up,
                        },
                        tauri_plugin_sql::Migration {
                            version: 2,
                            description: "create pending approvals table",
                            sql: "CREATE TABLE IF NOT EXISTS pending_approvals (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, call_data TEXT NOT NULL, run_state TEXT, created_at INTEGER NOT NULL);",
                            kind: tauri_plugin_sql::MigrationKind::Up,
                        },
                        tauri_plugin_sql::Migration {
                            version: 3,
                            description: "create audit log table",
                            sql: "CREATE TABLE IF NOT EXISTS audit_log (id TEXT PRIMARY KEY, ts INTEGER NOT NULL, session_id TEXT NOT NULL, tool TEXT NOT NULL, args_preview TEXT NOT NULL, decision TEXT NOT NULL, result TEXT NOT NULL);",
                            kind: tauri_plugin_sql::MigrationKind::Up,
                        },
                        tauri_plugin_sql::Migration {
                            // B2: kalıcı onay kuyruğunda ajan/run etiketi. Tablo
                            // v2'de burada oluşturulduğu için ALTER her kurulumda
                            // güvenlidir (temiz kurulumda da var).
                            //
                            // `usage_events` BİLİNÇLİ OLARAK buraya konmadı:
                            // tablo migration'larda değil, TS tarafında lazy
                            // `CREATE TABLE` ile oluşur (`db.ts`). Temiz bir
                            // kurulumda v4 sırasında tablo henüz yok → ALTER
                            // hata verir → migration başarısız → DB açılmaz.
                            // `usage_events.agent_id` bu yüzden `db.ts`
                            // açılışında (hata yutulan) ALTER ile eklenir.
                            version: 4,
                            description: "add agent_id/run_id to pending_approvals",
                            sql: "ALTER TABLE pending_approvals ADD COLUMN agent_id TEXT; ALTER TABLE pending_approvals ADD COLUMN run_id TEXT;",
                            kind: tauri_plugin_sql::MigrationKind::Up,
                        },
                    ],
                )
                .build(),
        )
        .setup(|app| {
            // Linux/Wayland: `decorations: false` pencerelerinde tao, sunucu
            // taraflı süslemeleri engellemek için `gtk_window_set_titlebar`
            // çağırır. Pencere görünür oluşturulursa GTK bu çağrıyı
            // "called on a realized window" uyarısıyla reddeder ve CSD
            // etkinleşmez. Pencereyi gizli oluşturup burada gösteriyoruz.
            //
            // Wayland'de `visible: false` ile açılan pencere kompozitörden
            // map isteği almadan aktifleşmez; bu durumda başlık çubuğu ve pencere
            // düğmeleri etkin pencereye gider. Göstermeyi odaklanma ile takip
            // ederek pencereyi gerçekten öne çıkarıyoruz.
            if let Some(window) = app.get_webview_window("main") {
                // Her açılışta tam ekran başla: pencere görünmeden önce
                // uygula ki splash ve arayüz ilk kareden tam ekran olsun.
                window.set_fullscreen(true)?;
                window.show()?;
                window.set_focus()?;
            }

            // 0.x → 1.0: düz metin `keys.json` kayıtlarını OS anahtar zincirine taşı.
            // Başarısız kayıtlar dosyada kalır, sonraki açılışta yeniden denenir.
            // Faz 4: D-Bus/Keychain erişimi açılışta UI thread'ini bloklamasın.
            // İsimli binding: `let _ = <future>` clippy `let_underscore_future`
            // lint'ine takılır. JoinHandle'ı tutmak/düşürmek görevi durdurmaz —
            // migration arka planda çalışmaya devam eder.
            let handle = app.handle().clone();
            let _migration = tauri::async_runtime::spawn_blocking(move || {
                commands::keystore::migrate_legacy_keys(&handle);
            });
            // Faz 10 — LSP boşta süpürmesi periyodik: yeni istek gelmese de
            // IDLE_TIMEOUT_MS'i geçen dil sunucuları kapatılır (RAM).
            let lsp_handle = app.handle().clone();
            let _lsp_sweeper = tauri::async_runtime::spawn(async move {
                let mut ticker = tokio::time::interval(Duration::from_secs(
                    commands::lsp::IDLE_SWEEP_INTERVAL_SECS,
                ));
                loop {
                    ticker.tick().await;
                    if let Some(state) = lsp_handle.try_state::<LspState>() {
                        state.sweep_idle("").await;
                    }
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            set_api_key,
            db_save_sessions,
            get_api_key,
            delete_api_key,
            key_status,
            has_any_key,
            key_hint,
            get_app_paths,
            stream_anthropic,
            list_dir,
            list_tree,
            memory_read,
            memory_append,
            read_file,
            read_file_full,
            read_files_batch,
            repo_team_defs,
            skills_list,
            store_tool_output,
            migrate_tool_outputs,
            grep_files,
            glob_files,
            lsp_status,
            lsp_diagnostics,
            lsp_definition,
            lsp_references,
            lsp_hover,
            lsp_stop,
            apply_patch,
            undo_patch,
            create_snapshot,
            list_snapshots,
            restore_snapshot,
            delete_snapshot,
            write_file,
            mcp_spawn,
            mcp_write,
            mcp_read,
            mcp_kill,
            exec_cmd,
            exec_cmd_stream,
            exec_cancel,
            git_detect,
            git_status,
            git_diff,
            git_log,
            git_show,
            git_branches,
            git_remotes,
            git_stage,
            git_unstage,
            git_discard,
            git_commit,
            git_switch,
            git_fetch,
            git_pull,
            git_push,
            git_init,
            git_team_worktree_add,
            git_team_worktree_list,
            git_team_worktree_remove,
            git_team_commit,
            git_team_merge_preview,
            git_team_merge,
            proxy_fetch,
            proxy_abort,
            memory_report,
            image_put,
            image_get,
            image_delete,
            update_support,
            window_is_fullscreen,
            window_set_fullscreen
        ])
        .on_window_event(|window, event| {
            // Faz 5: asılı MCP sunucusu kalmasın — pencere kapanışında child'ları öldür.
            if let tauri::WindowEvent::CloseRequested { .. } = event {
                if let Some(state) = window.try_state::<McpState>() {
                    state.kill_all();
                }
                if let Some(state) = window.try_state::<LspState>() {
                    state.kill_all();
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
