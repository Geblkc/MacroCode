mod secrets;

use std::sync::Mutex;

use secrets::SecretState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(SecretState(Mutex::new(Default::default())))
        .setup(|app| {
            secrets::load_from_disk(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            secrets::secret_get,
            secrets::secret_set,
            secrets::secret_delete
        ])
        .run(tauri::generate_context!())
        .expect("error while running MacroCode Mobile");
}
