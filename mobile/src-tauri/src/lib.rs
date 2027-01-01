mod db;
mod secrets;
mod stream;

use std::sync::Mutex;

use secrets::SecretState;
use stream::StreamState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(SecretState(Mutex::new(Default::default())))
        .manage(StreamState(Mutex::new(Default::default())))
        .setup(|app| {
            secrets::load_from_disk(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            secrets::secret_get,
            secrets::secret_set,
            secrets::secret_delete,
            secrets::secrets_clear_all,
            secrets::secret_backend,
            secrets::secret_status,
            db::db_load,
            db::db_save_sessions,
            db::db_save_settings,
            db::db_clear_all,
            stream::http_stream,
            stream::http_cancel
        ])
        .run(tauri::generate_context!())
        .expect("error while running MacroCode Mobile");
}
