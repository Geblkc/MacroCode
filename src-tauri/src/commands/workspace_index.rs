//! Faz 1 — workspace dosya indeksi.
//!
//! `grep` ve `list_tree` her çağrıda dosya ağacını yeniden yürüyordu. Bu modül
//! kök başına dosya listesini (göreli yol + boyut + mtime) bellekte tutar ve
//! `notify` ile geçersiz kılar.
//!
//! **Güvenlik notu:** indeks yalnızca bir ÖNBELLEKTİR; güvenlik kararı değildir.
//! Her komut yine `resolve_rooted` jail'inden geçer ve dosya okumaları blok
//! listeleriyle korunur. İndeks yürüyüşü de aynı `.gitignore` + blok
//! filtrelerini uygular; aksi hâlde model secret/build dosyalarını görürdü.

use super::fs::{
    canonical_root, is_blocked_dir, is_blocked_file_name, is_blocked_name_ext, is_env_prefixed,
    TreeEntry,
};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock, RwLock};

/// Güvenlik valfi: patolojik büyük ağaçlarda belleği sınırsız büyütme.
const INDEX_MAX_ENTRIES: usize = 100_000;
const INDEX_MAX_FILE_BYTES: u64 = 1024 * 1024;

struct IndexSlot {
    root: PathBuf,
    /// Watcher bir değişiklik gördüğünde `true`; bir sonraki snapshot yeniden kurar.
    dirty: AtomicBool,
    /// Watcher kurulamazsa önbellek kullanılmaz (eski davranışa güvenli dönüş).
    watcher_ok: AtomicBool,
    files: RwLock<Option<Arc<Vec<TreeEntry>>>>,
    build_lock: Mutex<()>,
    /// Watcher'ı canlı tutar; callback yalnızca atomik bayrağı işaretler.
    _watcher: Mutex<Option<notify::RecommendedWatcher>>,
}

static REGISTRY: OnceLock<Mutex<HashMap<String, Arc<IndexSlot>>>> = OnceLock::new();

fn registry() -> &'static Mutex<HashMap<String, Arc<IndexSlot>>> {
    REGISTRY.get_or_init(|| Mutex::new(HashMap::new()))
}

fn slot_for(root: &str) -> Result<Arc<IndexSlot>, String> {
    let canon = canonical_root(root)?;
    let key = canon.to_string_lossy().to_string();
    let mut reg = registry()
        .lock()
        .map_err(|_| "workspace indeksi kilidi zehirlendi".to_string())?;
    if let Some(slot) = reg.get(&key) {
        return Ok(slot.clone());
    }

    let slot = Arc::new(IndexSlot {
        root: canon.clone(),
        dirty: AtomicBool::new(true),
        watcher_ok: AtomicBool::new(false),
        files: RwLock::new(None),
        build_lock: Mutex::new(()),
        _watcher: Mutex::new(None),
    });
    attach_watcher(&slot, &canon);
    reg.insert(key, slot.clone());
    Ok(slot)
}

/// Testlerde watcher kurulmaz: geçici dizinler silinirken inotify/FS watcher
/// sızıntısı ve olay yarışı olmasın. Testler her snapshot'ta taze yürüyüş görür.
#[cfg(not(test))]
fn attach_watcher(slot: &Arc<IndexSlot>, dir: &Path) {
    use notify::{RecursiveMode, Watcher};

    let dirty = slot.clone();
    let watcher = notify::recommended_watcher(move |res: Result<notify::Event, notify::Error>| {
        if res.is_ok() {
            dirty.dirty.store(true, Ordering::Relaxed);
        }
    });
    let Ok(mut watcher) = watcher else {
        return;
    };
    if watcher.watch(dir, RecursiveMode::Recursive).is_err() {
        return;
    }
    if let Ok(mut guard) = slot._watcher.lock() {
        *guard = Some(watcher);
    }
    slot.watcher_ok.store(true, Ordering::Relaxed);
}

#[cfg(test)]
fn attach_watcher(_slot: &Arc<IndexSlot>, _dir: &Path) {}

/// Kökün dosya listesini döndürür (önbellekli).
///
/// Watcher yoksa her çağrıda yeniden yürür; watcher varsa `dirty` bayrağı
/// temizlenene kadar sonuç yeniden kullanılır. Yürüyüş sırasında gelen bir
/// olay `dirty`'yi tekrar `true` yapar; bu sayede sonraki çağrı tazelenir.
pub(crate) fn snapshot(root: &str) -> Result<Arc<Vec<TreeEntry>>, String> {
    let slot = slot_for(root)?;
    let can_cache = slot.watcher_ok.load(Ordering::Relaxed);
    if can_cache && !slot.dirty.load(Ordering::Relaxed) {
        if let Ok(guard) = slot.files.read() {
            if let Some(files) = guard.as_ref() {
                return Ok(files.clone());
            }
        }
    }

    let _build = slot
        .build_lock
        .lock()
        .map_err(|_| "workspace indeksi kilidi zehirlendi".to_string())?;
    if can_cache && !slot.dirty.load(Ordering::Relaxed) {
        if let Ok(guard) = slot.files.read() {
            if let Some(files) = guard.as_ref() {
                return Ok(files.clone());
            }
        }
    }

    // Yürüyüşten ÖNCE temizle: yürüyüş sırasında gelen olay bayrağı yeniden
    // `true` yapar ve sonuç bayat kabul edilir.
    slot.dirty.store(false, Ordering::Relaxed);
    let files = Arc::new(build_index(&slot.root)?);
    if let Ok(mut guard) = slot.files.write() {
        *guard = Some(files.clone());
    }
    Ok(files)
}

/// Ağacı yürüyüp dosya listesini üretir. `grep` ile aynı filtreler: bloklu
/// dizin/dosyalar, secret uzantıları, `.gitignore` ve `.ignore`.
pub(crate) fn build_index(root: &Path) -> Result<Vec<TreeEntry>, String> {
    let mut builder = ignore::WalkBuilder::new(root);
    builder
        // Eski davranış: `.github`, `.eslintrc` gibi dotfile'lar aranır;
        // `.git`/`.macrocode`/`.ssh` blok listesiyle elenir.
        .hidden(false)
        .follow_links(false)
        // `.git` klasörü olmayan sade klasörlerde de `.gitignore`'a uy.
        .require_git(false)
        .git_ignore(true)
        .git_global(true)
        .git_exclude(true)
        .parents(true)
        .max_filesize(Some(INDEX_MAX_FILE_BYTES));
    builder.filter_entry(|entry| {
        let name = entry.file_name().to_string_lossy();
        if name == ".DS_Store" {
            return false;
        }
        match entry.file_type() {
            Some(ft) if ft.is_dir() => !is_blocked_dir(&name),
            Some(_) => {
                !(is_blocked_file_name(&name)
                    || is_env_prefixed(&name)
                    || is_blocked_name_ext(&name))
            }
            None => false,
        }
    });

    let mut out: Vec<TreeEntry> = Vec::new();
    for entry in builder.build().filter_map(|e| e.ok()) {
        if out.len() >= INDEX_MAX_ENTRIES {
            break;
        }
        if !entry.file_type().map(|t| t.is_file()).unwrap_or(false) {
            continue;
        }
        let path = entry.path();
        let rel = path
            .strip_prefix(root)
            .map(|p| p.to_string_lossy().replace('\\', "/"))
            .unwrap_or_default();
        if rel.is_empty() {
            continue;
        }
        let meta = entry.metadata().ok();
        let size = meta.as_ref().map(|m| m.len()).unwrap_or(0);
        let mtime = meta
            .as_ref()
            .and_then(|m| m.modified().ok())
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_secs())
            .unwrap_or(0);
        out.push(TreeEntry {
            path: rel,
            size,
            mtime,
        });
    }
    out.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(out)
}

/// Test/teşhis için indeksi bellekten atar (watcher düşer).
#[allow(dead_code)]
pub(crate) fn clear() {
    if let Ok(mut reg) = registry().lock() {
        reg.clear();
    }
}

/// Bir snapshot'ın ne zaman üretildiğini raporlar (teşhis/test).
#[allow(dead_code)]
pub(crate) fn is_cached(root: &str) -> bool {
    let Ok(canon) = canonical_root(root) else {
        return false;
    };
    let key = canon.to_string_lossy().to_string();
    let Ok(reg) = registry().lock() else {
        return false;
    };
    reg.get(&key)
        .map(|s| s.watcher_ok.load(Ordering::Relaxed) && !s.dirty.load(Ordering::Relaxed))
        .unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn kok(ad: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!(
            "macrocode-index-{}-{}-{}",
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
    fn build_index_gitignore_ve_bloklari_uygular() {
        let root = kok("filtre");
        std::fs::write(root.join(".gitignore"), "gizli/\n*.log\n").unwrap();
        std::fs::write(root.join("a.ts"), "x").unwrap();
        std::fs::write(root.join("debug.log"), "x").unwrap();
        std::fs::create_dir_all(root.join("gizli")).unwrap();
        std::fs::write(root.join("gizli/b.ts"), "x").unwrap();
        std::fs::create_dir_all(root.join("node_modules")).unwrap();
        std::fs::write(root.join("node_modules/c.js"), "x").unwrap();
        std::fs::write(root.join(".env"), "S=1").unwrap();

        let entries = build_index(&root).unwrap();
        let paths: Vec<&str> = entries.iter().map(|e| e.path.as_str()).collect();
        assert!(paths.contains(&"a.ts"), "paths: {paths:?}");
        assert!(
            !paths.iter().any(|p| p.contains("gizli")),
            "paths: {paths:?}"
        );
        assert!(!paths.contains(&"debug.log"), "paths: {paths:?}");
        assert!(
            !paths.iter().any(|p| p.contains("node_modules")),
            "paths: {paths:?}"
        );
        assert!(!paths.contains(&".env"), "paths: {paths:?}");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn snapshot_yeni_dosyayi_gorur_ve_mtime_doner() {
        let root = kok("taze");
        std::fs::write(root.join("a.ts"), "x").unwrap();
        let r = root.to_str().unwrap();
        let first = snapshot(r).unwrap();
        assert_eq!(first.len(), 1);
        assert_eq!(first[0].path, "a.ts");
        assert!(first[0].mtime > 0);

        // Testlerde watcher kapalıdır → her snapshot taze yürüyüş yapar.
        std::fs::write(root.join("b.ts"), "y").unwrap();
        let second = snapshot(r).unwrap();
        assert_eq!(second.len(), 2);
        let _ = std::fs::remove_dir_all(&root);
    }
}
