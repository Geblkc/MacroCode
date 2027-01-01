//! Sağlayıcı API anahtarları için cihaz-içi depo.
//!
//! - **Android:** içerik AndroidKeyStore'da yaşayan, dışa aktarılamayan bir
//!   AES-GCM anahtarıyla şifrelenir (`secrets.enc`). Anahtar dosya sistemine
//!   yazılmaz. Eski düz metin `secrets.json` ilk açılışta taşınıp silinir.
//! - **Diğer platformlar (masaüstü önizleme / test):** uygulama veri dizinindeki
//!   `secrets.json` (Unix'te 0600).
//!
//! Frontend yalnızca `secret_get/set/delete`, `secret_backend` ve
//! `secrets_clear_all` komutlarını görür.

use std::collections::HashMap;
use std::fs;
use std::io::Write;
use std::path::PathBuf;
use std::sync::Mutex;

use tauri::{AppHandle, Manager, State};

#[cfg(target_os = "android")]
#[path = "keystore_android.rs"]
mod keystore_android;

#[cfg(target_os = "android")]
const STORE_FILE: &str = "secrets.enc";
#[cfg(not(target_os = "android"))]
const STORE_FILE: &str = "secrets.json";
const LEGACY_FILE: &str = "secrets.json";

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

fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("app_data_dir: {e}"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("create dir: {e}"))?;
    Ok(dir)
}

fn store_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(data_dir(app)?.join(STORE_FILE))
}

fn encode(app: &AppHandle, plaintext: &[u8]) -> Result<Vec<u8>, String> {
    #[cfg(target_os = "android")]
    {
        let _ = app;
        keystore_android::encrypt(plaintext)
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Ok(plaintext.to_vec())
    }
}

fn decode(app: &AppHandle, stored: &[u8]) -> Result<Vec<u8>, String> {
    #[cfg(target_os = "android")]
    {
        let _ = app;
        keystore_android::decrypt(stored)
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Ok(stored.to_vec())
    }
}

fn write_atomic(app: &AppHandle, map: &HashMap<String, String>) -> Result<(), String> {
    let path = store_path(app)?;
    let tmp = path.with_extension("tmp");
    let json = serde_json::to_vec_pretty(map).map_err(|e| format!("serialize: {e}"))?;
    let data = encode(app, &json)?;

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
    // Eski düz metin dosya kalmışsa (Android taşıması) sil
    let legacy = data_dir(app)?.join(LEGACY_FILE);
    if legacy != path && legacy.exists() {
        let _ = fs::remove_file(legacy);
    }
    Ok(())
}

fn read_map(app: &AppHandle) -> Option<HashMap<String, String>> {
    let path = store_path(app).ok()?;
    if let Ok(stored) = fs::read(&path) {
        if let Ok(plain) = decode(app, &stored) {
            if let Ok(map) = serde_json::from_slice::<HashMap<String, String>>(&plain) {
                return Some(map);
            }
        }
    }
    // Android: henüz şifreli dosya yokken eski düz metin dosyayı oku
    #[cfg(target_os = "android")]
    {
        let legacy = data_dir(app).ok()?.join(LEGACY_FILE);
        let bytes = fs::read(legacy).ok()?;
        return serde_json::from_slice::<HashMap<String, String>>(&bytes).ok();
    }
    #[cfg(not(target_os = "android"))]
    None
}

/// Uygulama açılışında dosyadaki anahtarları belleğe yükler.
/// Android'de eski düz metin dosya şifreli biçime taşınır ve silinir.
pub fn load_from_disk(app: &AppHandle) {
    let Some(map) = read_map(app) else {
        return;
    };
    #[cfg(target_os = "android")]
    {
        if store_path(app).map(|p| !p.exists()).unwrap_or(false) {
            let _ = write_atomic(app, &map);
        }
    }
    let Some(state) = app.try_state::<SecretState>() else {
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

/// Tüm anahtarları bellekten ve diskten siler ("tüm verileri sil" akışı).
#[tauri::command]
pub fn secrets_clear_all(app: AppHandle, state: State<'_, SecretState>) -> Result<(), String> {
    let mut guard = state.0.lock().map_err(|_| "state poisoned".to_string())?;
    guard.clear();
    let path = store_path(&app)?;
    if path.exists() {
        fs::remove_file(&path).map_err(|e| format!("remove secrets: {e}"))?;
    }
    let legacy = data_dir(&app)?.join(LEGACY_FILE);
    if legacy.exists() {
        let _ = fs::remove_file(legacy);
    }
    Ok(())
}

/// Kayıtlı anahtarı olan sağlayıcı kimliklerini döndürür (anahtar değerleri dönmez).
#[tauri::command]
pub fn secret_status(state: State<'_, SecretState>) -> Vec<String> {
    let Ok(guard) = state.0.lock() else {
        return Vec::new();
    };
    let mut ids: Vec<String> = guard
        .iter()
        .filter(|(_, v)| !v.trim().is_empty())
        .map(|(k, _)| k.clone())
        .collect();
    ids.sort();
    ids
}

/// Anahtarların hangi koruma katmanında tutulduğunu bildirir (UI uyarısı için).
#[tauri::command]
pub fn secret_backend() -> &'static str {
    #[cfg(target_os = "android")]
    {
        "android-keystore"
    }
    #[cfg(not(target_os = "android"))]
    {
        "file"
    }
}
