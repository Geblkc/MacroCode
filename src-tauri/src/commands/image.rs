//! Faz 10 (P2-14) — görsel deposu (disk).
//!
//! Ekli görseller oturum JSON'unda data URL olarak değil `img:<hash>`
//! referansıyla tutulur; asıl baytlar `app_data_dir/images/<hash>.dat`
//! altında saklanır. Böylece boot'ta tüm arşivin base64 görselleri heap'e
//! girmez, SQLite satırları şişmez ve sağlayıcıya istek anında yalnız
//! kullanılan görsel çözülür.
//!
//! İçerik-adresli olduğu için yazma idempotenttir: aynı hash dosyası zaten
//! varsa disk tekrar yazılmaz. Tarayıcı/dev yolu (Tauri yok) localStorage
//! deposuna düşer (`src/lib/imageDepot.ts`).

use super::blocking;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

const IMAGES_DIR: &str = "images";
const IMAGE_REF_PREFIX: &str = "img:";
const MAX_IMAGE_DATA_BYTES: usize = 32 * 1024 * 1024;

/// `img:<hash>` referansını güvenli dosya köküne çevirir.
/// Yol ayracı / büyük harf / `..` içeren girişler reddedilir (path traversal).
fn safe_file_stem(id: &str) -> Result<String, String> {
    let stem = id.strip_prefix(IMAGE_REF_PREFIX).unwrap_or(id);
    if stem.is_empty()
        || stem.len() > 64
        || !stem
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
    {
        return Err("geçersiz görsel kimliği".to_string());
    }
    Ok(stem.to_string())
}

fn image_path(dir: &Path, id: &str) -> Result<PathBuf, String> {
    let stem = safe_file_stem(id)?;
    Ok(dir.join(format!("{stem}.dat")))
}

fn write_image_file(dir: &Path, id: &str, data: &str) -> Result<(), String> {
    if !data.starts_with("data:image/") {
        return Err("görsel verisi data:image/... olmalı".to_string());
    }
    if data.len() > MAX_IMAGE_DATA_BYTES {
        return Err(format!(
            "görsel çok büyük ({} bayt > {MAX_IMAGE_DATA_BYTES})",
            data.len()
        ));
    }
    let path = image_path(dir, id)?;
    // İçerik-adresli: aynı içerik zaten diskteyse tekrar yazma.
    if path.is_file() {
        return Ok(());
    }
    std::fs::create_dir_all(dir).map_err(|e| format!("görsel dizini oluşturulamadı: {e}"))?;
    // Atomik yazma: yarım dosya (çökme anı) kalıcı bozuk görsel bırakmasın.
    let tmp = dir.join(format!(
        "{}.tmp-{}",
        safe_file_stem(id)?,
        std::process::id()
    ));
    std::fs::write(&tmp, data).map_err(|e| format!("görsel yazılamadı: {e}"))?;
    if let Err(e) = std::fs::rename(&tmp, &path) {
        let _ = std::fs::remove_file(&tmp);
        // Windows'ta hedef varsa rename başarısız olabilir; yarışta içerik aynı.
        if !path.is_file() {
            return Err(format!("görsel taşınamadı: {e}"));
        }
    }
    Ok(())
}

fn read_image_file(dir: &Path, id: &str) -> Result<Option<String>, String> {
    let path = image_path(dir, id)?;
    match std::fs::read_to_string(&path) {
        Ok(text) => Ok(Some(text)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("görsel okunamadı: {e}")),
    }
}

fn delete_image_file(dir: &Path, id: &str) -> Result<bool, String> {
    let path = image_path(dir, id)?;
    match std::fs::remove_file(&path) {
        Ok(()) => Ok(true),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(format!("görsel silinemedi: {e}")),
    }
}

fn images_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("veri dizini bulunamadı: {e}"))?;
    Ok(dir.join(IMAGES_DIR))
}

/// Görseli diske yazar (içerik-adresli, idempotent). `id` = `img:<hash>`.
#[tauri::command]
pub async fn image_put(app: AppHandle, id: String, data: String) -> Result<(), String> {
    let dir = images_dir(&app)?;
    blocking(move || write_image_file(&dir, &id, &data)).await
}

/// Referansı data URL'ye çözer (yoksa `None`).
#[tauri::command]
pub async fn image_get(app: AppHandle, id: String) -> Result<Option<String>, String> {
    let dir = images_dir(&app)?;
    blocking(move || read_image_file(&dir, &id)).await
}

/// Referansı diskten siler (`true` = dosya vardı).
#[tauri::command]
pub async fn image_delete(app: AppHandle, id: String) -> Result<bool, String> {
    let dir = images_dir(&app)?;
    blocking(move || delete_image_file(&dir, &id)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(ad: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!(
            "macrocode-image-{}-{}-{}",
            std::process::id(),
            ad,
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&p).unwrap();
        p
    }

    #[test]
    fn guvenli_kimlik_dogrulanir() {
        assert_eq!(safe_file_stem("img:abc123").unwrap(), "abc123");
        assert_eq!(safe_file_stem("abc123").unwrap(), "abc123");
        for bad in [
            "",
            "img:",
            "img:../etc",
            "img:a/b",
            "img:ABC",
            "img:a b",
            "img:a\\b",
            "img:é",
        ] {
            assert!(safe_file_stem(bad).is_err(), "kabul edilmemeli: {bad}");
        }
        assert!(safe_file_stem(&format!("img:{}", "a".repeat(65))).is_err());
    }

    #[test]
    fn yaz_oku_sil_ve_idempotent_yazma() {
        let dir = temp_dir("rw");
        let id = "img:abc123";
        let data = "data:image/jpeg;base64,QUJD";
        assert!(read_image_file(&dir, id).unwrap().is_none());
        write_image_file(&dir, id, data).unwrap();
        assert_eq!(read_image_file(&dir, id).unwrap().as_deref(), Some(data));
        // İkinci yazma var olan dosyayı bozmaz (idempotent).
        write_image_file(&dir, id, data).unwrap();
        assert_eq!(read_image_file(&dir, id).unwrap().as_deref(), Some(data));
        // Geçersiz veri reddedilir.
        assert!(write_image_file(&dir, "img:def", "metin").is_err());
        assert!(write_image_file(&dir, "../kacis", data).is_err());
        // Silme + yokken silme.
        assert!(delete_image_file(&dir, id).unwrap());
        assert!(!delete_image_file(&dir, id).unwrap());
        assert!(read_image_file(&dir, id).unwrap().is_none());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn data_url_disi_ve_yol_kacisi_reddedilir() {
        let dir = temp_dir("reject");
        assert!(write_image_file(&dir, "img:ok", "data:text/plain;base64,QQ==").is_err());
        assert!(read_image_file(&dir, "img:../../secret").is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
