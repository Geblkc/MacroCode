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
/// Aynı anda bellekte tutulan kök sayısı. Sınırsız sayaçta her açılan
/// proje bir daha düşmüyordu: her slot 100 bin dosyalık `Vec<TreeEntry>` +
/// bir `notify` watcher (inotify/fsevents FD'si) tutuyor. Faz 10 (RAM):
/// 4 → 2; aktif çalışma kökü + önceki kök yeterli, her ek slot on MB'lar.
const INDEX_MAX_SLOTS: usize = 2;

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
    /// LRU damgası (monoton sayaç; slot her erişimde güncellenir).
    last_used: std::sync::atomic::AtomicU64,
}

static USE_COUNTER: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

fn touch(slot: &IndexSlot) {
    // Global monoton sayaç → slot'lar arasında karşılaştırılabilir sıra.
    let seq = USE_COUNTER.fetch_add(1, Ordering::Relaxed);
    slot.last_used.store(seq, Ordering::Relaxed);
}

/// `INDEX_MAX_SLOTS`'u aştıysa en eski (en az kullanılan) durumları düşürür.
///
/// Saf fonksiyon: `(anahtar, son kullanım damgası)` listesinden silinecek
/// anahtarları döndürür. `keep_key` asla seçilmez. Böylece LRU kararı
/// registry olmadan da test edilebilir.
fn lru_victims(entries: &[(String, u64)], keep_key: &str, limit: usize) -> Vec<String> {
    let mut out = Vec::new();
    let mut remaining = entries.len();
    let mut sorted: Vec<&(String, u64)> = entries.iter().collect();
    sorted.sort_by_key(|(_, ts)| *ts);
    for (key, _) in sorted {
        if remaining <= limit {
            break;
        }
        if key == keep_key {
            continue;
        }
        out.push(key.clone());
        remaining -= 1;
    }
    out
}

/// Registry `INDEX_MAX_SLOTS`'u aştıysa en eski (en az kullanılan) slotları düşürür.
/// Düşen slotun `Arc` sayacı sıfıra inince watcher da kapanır (FD serbest).
fn evict_oldest(reg: &mut HashMap<String, Arc<IndexSlot>>, keep_key: &str) {
    let entries: Vec<(String, u64)> = reg
        .iter()
        .map(|(k, s)| (k.clone(), s.last_used.load(Ordering::Relaxed)))
        .collect();
    for key in lru_victims(&entries, keep_key, INDEX_MAX_SLOTS) {
        reg.remove(&key);
    }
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
        touch(slot);
        return Ok(slot.clone());
    }

    let slot = Arc::new(IndexSlot {
        root: canon.clone(),
        dirty: AtomicBool::new(true),
        watcher_ok: AtomicBool::new(false),
        files: RwLock::new(None),
        build_lock: Mutex::new(()),
        _watcher: Mutex::new(None),
        last_used: std::sync::atomic::AtomicU64::new(0),
    });
    touch(&slot);
    attach_watcher(&slot, &canon);
    reg.insert(key.clone(), slot.clone());
    evict_oldest(&mut reg, &key);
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
    // Testler paralel koşarken bir panik kilidi zehirleyebilir; toparla.
    let mut reg = registry().lock().unwrap_or_else(|e| e.into_inner());
    reg.clear();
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

    /// Registry global olduğundan slot sayısını ölçen testler paralel
    /// koşarsa birbirinin slot'larını görür → testleri serileştir.
    static TEST_LOCK: Mutex<()> = Mutex::new(());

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
        // Registry slot sınırı 2: paralel LRU testi bir slot ekleyip bizimkini
        // düşürmesin diye serileştir.
        let _guard = TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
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

    /// LRU kararı saf fonksiyonda test edilir (global registry'den bağımsız;
    /// testler paralel koşarken başka testler de registry'ye slot ekler).
    #[test]
    fn lru_en_eski_kayitlari_secer_ve_korunan_anahtara_dokunmaz() {
        let entries: Vec<(String, u64)> = vec![
            ("a".into(), 1),
            ("b".into(), 2),
            ("c".into(), 3),
            ("d".into(), 4),
        ];
        // 4 kayıt, limit 2 → en eski iki (a, b) düşer.
        let mut victims = lru_victims(&entries, "keep", 2);
        victims.sort();
        assert_eq!(victims, vec!["a".to_string(), "b".to_string()]);

        // `keep_key` asla seçilmez: a en eski olsa da korunur.
        let victims = lru_victims(&entries, "a", 2);
        assert!(!victims.contains(&"a".to_string()));
        assert_eq!(victims.len(), 2);

        // Sınır zaten aşılmıyorsa kimse düşmez.
        assert!(lru_victims(&entries, "keep", 4).is_empty());
        assert!(lru_victims(&entries, "keep", 10).is_empty());
    }

    #[test]
    fn lru_victims_tum_anahtarlar_korunuyorsa_bosalir() {
        let entries: Vec<(String, u64)> = vec![("a".into(), 1), ("b".into(), 2), ("c".into(), 3)];
        // Tek korunan anahtar + limit 0 → korunan dışındakiler gider.
        let mut victims = lru_victims(&entries, "b", 0);
        victims.sort();
        assert_eq!(victims, vec!["a".to_string(), "c".to_string()]);

        // Tüm anahtarlar korunuyorsa (tek giriş, o da keep) → boş.
        let only: Vec<(String, u64)> = vec![("a".into(), 1)];
        assert!(lru_victims(&only, "a", 0).is_empty());
    }

    /// `evict_oldest` registry'yi `INDEX_MAX_SLOTS` üstüne koymaz (yerel map
    /// ile test edilir; global registry'ye dokunmaz).
    #[test]
    fn evict_oldest_yerel_map_siniri_as_maz() {
        fn slot(ts: u64) -> Arc<IndexSlot> {
            Arc::new(IndexSlot {
                root: PathBuf::new(),
                dirty: AtomicBool::new(true),
                watcher_ok: AtomicBool::new(false),
                files: RwLock::new(None),
                build_lock: Mutex::new(()),
                _watcher: Mutex::new(None),
                last_used: std::sync::atomic::AtomicU64::new(ts),
            })
        }
        let mut map: HashMap<String, Arc<IndexSlot>> = HashMap::new();
        for i in 0..(INDEX_MAX_SLOTS + 3) as u64 {
            map.insert(format!("k{i}"), slot(i + 1));
        }
        evict_oldest(&mut map, "keep");
        assert_eq!(map.len(), INDEX_MAX_SLOTS, "sınır uygulanmadı");
        // En eski üç düşmüş olmalı.
        assert!(!map.contains_key("k0"));
        assert!(!map.contains_key("k1"));
        assert!(!map.contains_key("k2"));
        assert!(map.contains_key(&format!("k{}", INDEX_MAX_SLOTS + 2)));
    }

    /// Global registry'ye dokunan test: slot sayısı sınırı + erişimin LRU
    /// sırasını tazelemesi. Testler paralel koştuğu için `TEST_LOCK` ile
    /// serileştirilir ve başlangıçta registry temizlenir.
    #[test]
    fn erisim_lru_sirasini_tazeler() {
        let _guard = TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        clear();
        let a = kok("lru-touch-a");
        let b = kok("lru-touch-b");
        std::fs::write(a.join("a.ts"), "x").unwrap();
        std::fs::write(b.join("b.ts"), "y").unwrap();
        let key_a = canonical_root(a.to_str().unwrap())
            .unwrap()
            .to_string_lossy()
            .to_string();
        let key_b = canonical_root(b.to_str().unwrap())
            .unwrap()
            .to_string_lossy()
            .to_string();
        let _ = snapshot(a.to_str().unwrap()).unwrap();
        let _ = snapshot(b.to_str().unwrap()).unwrap();
        // a'ya tekrar eriş → a'nın damgası b'den yeni olur.
        let _ = snapshot(a.to_str().unwrap()).unwrap();
        {
            let reg = registry().lock().unwrap();
            let ts_a = reg[&key_a].last_used.load(Ordering::Relaxed);
            let ts_b = reg[&key_b].last_used.load(Ordering::Relaxed);
            assert!(ts_a > ts_b, "erişim LRU sırasını tazelemeli");
        }
        clear();
        let _ = std::fs::remove_dir_all(&a);
        let _ = std::fs::remove_dir_all(&b);
    }
}
