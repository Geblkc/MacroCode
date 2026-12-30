//! Sağlayıcı API anahtarları için cihaz-içi depo.
//!
//! Anahtarlar uygulamanın özel veri dizinindeki `secrets.json` dosyasında tutulur.
//! Android/iOS uygulama kum havuzu bu dizini diğer uygulamalardan yalıtır; Unix'te
//! dosya izinleri 0600'e sabitlenir. Android Keystore / iOS Keychain'e taşıma
//! sonraki adımdır (arayüz aynı kalır: `secret_get/set/delete`).

use std::collections::HashMap;
use std::fs;
use std::io::Write;
use std::path::PathBuf;
use std::sync::Mutex;

use tauri::{AppHandle, Manager, State};

pub struct SecretState(pub Mutex<HashMap<String, String>>);

fn valid_provider(provider: &str) -> Result<(), String> {
    if provider.is_empty()
        || provider.len() > 64
        || !provider
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
    {
        return Err("invalid provider id".into());
    }
    Ok(())
}

fn store_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("app_data_dir: {e}"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("create dir: {e}"))?;
    Ok(dir.join("secrets.json"))
}

fn write_atomic(app: &AppHandle, map: &HashMap<String, String>) -> Result<(), String> {
    let path = store_path(app)?;
    let tmp = path.with_extension("json.tmp");
    let data = serde_json::to_vec_pretty(map).map_err(|e| format!("serialize: {e}"))?;

    let mut opts = fs::OpenOptions::new();
    opts.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut file = opts.open(&tmp).map_err(|e| format!("open tmp: {e}"))?;
    file.write_all(&data).map_err(|e| format!("write: {e}"))?;
    file.sync_all().map_err(|e| format!("sync: {e}"))?;
    drop(file);
    fs::rename(&tmp, &path).map_err(|e| format!("rename: {e}"))?;
    Ok(())
}

/// Uygulama açılışında dosyadaki anahtarları belleğe yükler.
pub fn load_from_disk(app: &AppHandle) {
    let Some(state) = app.try_state::<SecretState>() else {
        return;
    };
    let Ok(path) = store_path(app) else {
        return;
    };
    let Ok(bytes) = fs::read(&path) else {
        return;
    };
    let Ok(map) = serde_json::from_slice::<HashMap<String, String>>(&bytes) else {
        return;
    };
    if let Ok(mut guard) = state.0.lock() {
        *guard = map;
    };
}

#[tauri::command]
pub fn secret_get(
    state: State<'_, SecretState>,
    provider: String,
) -> Result<Option<String>, String> {
    valid_provider(&provider)?;
    let guard = state.0.lock().map_err(|_| "state poisoned".to_string())?;
    Ok(guard.get(&provider).cloned())
}

#[tauri::command]
pub fn secret_set(
    app: AppHandle,
    state: State<'_, SecretState>,
    provider: String,
    value: String,
) -> Result<(), String> {
    valid_provider(&provider)?;
    let mut guard = state.0.lock().map_err(|_| "state poisoned".to_string())?;
    let trimmed = value.trim().to_string();
    if trimmed.is_empty() {
        guard.remove(&provider);
    } else {
        guard.insert(provider.clone(), trimmed);
    }
    write_atomic(&app, &guard)?;
    Ok(())
}

#[tauri::command]
pub fn secret_delete(
    app: AppHandle,
    state: State<'_, SecretState>,
    provider: String,
) -> Result<(), String> {
    valid_provider(&provider)?;
    let mut guard = state.0.lock().map_err(|_| "state poisoned".to_string())?;
    guard.remove(&provider);
    write_atomic(&app, &guard)?;
    Ok(())
}
