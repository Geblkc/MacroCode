//! Tool çıktısı artifact'leri ve ortak context politikası.
//!
//! TS tarafı `src/lib/engine/toolOutputPolicy.json` dosyasını import eder; Rust
//! aynı dosyayı `include_str!` ile gömer. Böylece iki tarafın eşikleri
//! kayamaz.

use serde::{Deserialize, Serialize};
use std::fs::{File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::OnceLock;
use std::time::{Duration, SystemTime};

const POLICY_JSON: &str = include_str!("../../../src/lib/engine/toolOutputPolicy.json");
/// Eski oturumların mantıksal yolu ve migration kaynağı.
const OUTPUT_DIR_NAME: &str = "tool-outputs";
/// OS geçici dizini altındaki uygulama artifact kökü.
const ARTIFACT_TMP_DIR: &str = "macrocode-artifacts";
const ARTIFACT_PREFIX: &str = "tool-output-";
const ARTIFACT_TTL: Duration = Duration::from_secs(7 * 24 * 60 * 60);

static ARTIFACT_COUNTER: AtomicU64 = AtomicU64::new(0);

/// Çakışma olasılığı çok düşük, deterministik ve güvenli artifact adı üretir.
/// `create_new` yine de son savunma katmanıdır.
pub fn new_artifact_name() -> String {
    let n = ARTIFACT_COUNTER.fetch_add(1, Ordering::Relaxed);
    let pid = std::process::id();
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    format!("{ARTIFACT_PREFIX}{pid}-{nanos:x}-{n:x}.log")
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolOutputPolicy {
    pub soft_max_chars: usize,
    pub head_chars: usize,
    pub tail_chars: usize,
    pub hard_max_bytes: u64,
    pub hard_max_lines: u64,
    pub summary_max_chars: usize,
}

static POLICY: OnceLock<ToolOutputPolicy> = OnceLock::new();

pub fn output_policy() -> &'static ToolOutputPolicy {
    POLICY.get_or_init(|| {
        serde_json::from_str(POLICY_JSON)
            .unwrap_or_else(|e| panic!("tool output policy JSON bozuk: {e}"))
    })
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolArtifact {
    /// Artifact adı (`.log` uzantısı hariç).
    pub id: String,
    /// Temp konumundaki mutlak yol.
    pub path: String,
    pub bytes: u64,
    pub lines: u64,
    pub summary: String,
}

fn err(msg: impl Into<String>) -> String {
    msg.into()
}

/// Unicode scalar değer sayısı.
pub fn char_count(text: &str) -> usize {
    text.chars().count()
}

/// Satır sayısı: Sondaki newline'ı saymayan son satırı da hesaba katar.
pub fn line_count_bytes(bytes: &[u8]) -> u64 {
    if bytes.is_empty() {
        return 0;
    }
    let newlines = bytes.iter().filter(|b| **b == b'\n').count() as u64;
    if bytes.last() == Some(&b'\n') {
        newlines
    } else {
        newlines + 1
    }
}

pub fn clamp_summary(text: &str, max: usize) -> String {
    one_line(text, max)
}

fn one_line(text: &str, max: usize) -> String {
    if max == 0 {
        return String::new();
    }
    let mut out = String::new();
    let mut count = 0usize;
    let mut pending_space = false;
    let mut seen_content = false;
    let mut overflow = false;

    for ch in text.chars() {
        if ch.is_whitespace() {
            if seen_content {
                pending_space = true;
            }
            continue;
        }
        if pending_space {
            if count >= max {
                overflow = true;
                break;
            }
            out.push(' ');
            count += 1;
            pending_space = false;
        }
        if count >= max {
            overflow = true;
            break;
        }
        out.push(ch);
        count += 1;
        seen_content = true;
    }

    if !overflow {
        return out;
    }
    let mut bounded = out.chars().take(max - 1).collect::<String>();
    bounded.push('…');
    bounded
}

/// Deterministik özet: ilk/son anlamlı satırlar. Model çağrısı yapmaz.
pub fn summarize_text(text: &str) -> String {
    let mut first = None;
    let mut last = None;
    let mut meaningful_lines = 0usize;
    for line in text.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let bounded = one_line(trimmed, 220);
        meaningful_lines += 1;
        if first.is_none() {
            first = Some(bounded.clone());
        }
        last = Some(bounded);
    }

    let (Some(first), Some(last)) = (first, last) else {
        return "Output is empty.".to_string();
    };
    if meaningful_lines == 1 || first == last {
        format!("First/last line: {first}")
    } else {
        format!("First line: {first} Last line: {last}")
    }
}

fn take_head(text: &str, max: usize) -> &str {
    if max == 0 {
        return "";
    }
    match text.char_indices().nth(max) {
        Some((idx, _)) => &text[..idx],
        None => text,
    }
}

fn take_tail(text: &str, max: usize) -> &str {
    if max == 0 {
        return "";
    }
    let total = text.chars().count();
    if total <= max {
        return text;
    }
    let skip = total - max;
    text.char_indices()
        .nth(skip)
        .map(|(idx, _)| &text[idx..])
        .unwrap_or("")
}

fn artifact_id(name: &str) -> String {
    name.strip_suffix(".log").unwrap_or(name).to_string()
}

fn valid_artifact_name(name: &str) -> bool {
    let Some(stem) = name.strip_suffix(".log") else {
        return false;
    };
    let Some(suffix) = stem.strip_prefix(ARTIFACT_PREFIX) else {
        return false;
    };
    if suffix.is_empty() || stem.len() > 128 {
        return false;
    }
    stem.chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// Kanonik workspace kökünden kararlı ve dosya sistemi dostu bir klasör adı.
///
/// FNV-1a kullanılır: `DefaultHasher`'ın aksine sürümler arasında ve süreçler
/// arasında aynı girdi için aynı değeri üretir. Böylece uygulama yeniden
/// başladığında aynı workspace aynı temp klasörünü bulur.
fn workspace_key(canonical: &Path) -> String {
    let mut text = canonical.to_string_lossy().into_owned();
    if cfg!(windows) {
        text = text.to_lowercase();
    }
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in text.as_bytes() {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    let label = canonical
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("workspace");
    let label: String = label
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .take(32)
        .collect();
    let label = label.trim_matches('-');
    if label.is_empty() {
        format!("{hash:016x}")
    } else {
        format!("{label}-{hash:016x}")
    }
}

/// Görünen/yazılan temp kökü. Kanonikleştirilmez; Windows'ta `\\?\` öneki
/// veya macOS `/var` symlink'i modele gösterilen yolu çirkinleştirmesin.
fn artifact_tmp_root() -> PathBuf {
    std::env::temp_dir().join(ARTIFACT_TMP_DIR)
}

/// Güvenlik karşılaştırması için kanonik temp kökü.
fn canonical_temp_root() -> Result<PathBuf, String> {
    std::env::temp_dir()
        .canonicalize()
        .map_err(|e| err(format!("geçici dizin bulunamadı: {e}")))
}

/// Dizini yalnızca sahibi tarafından erişilebilir olacak şekilde oluşturur.
/// Symlink ile dışarı yönlendirme reddedilir.
fn ensure_private_dir(dir: &Path, temp_root: &Path) -> Result<PathBuf, String> {
    std::fs::create_dir_all(dir)
        .map_err(|e| err(format!("artifact dizini oluşturulamadı: {e}")))?;
    if std::fs::symlink_metadata(dir)
        .map(|m| m.file_type().is_symlink())
        .unwrap_or(false)
    {
        return Err(err("artifact dizini symlink olamaz"));
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700));
    }
    let canon = dir
        .canonicalize()
        .map_err(|e| err(format!("artifact dizini okunamadı: {e}")))?;
    if !canon.starts_with(temp_root) {
        return Err(err("artifact dizini geçici dizin dışında"));
    }
    Ok(canon)
}

fn cleanup_old_artifacts(dir: &Path) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    let now = SystemTime::now();
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if !valid_artifact_name(&name) {
            continue;
        }
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        let Ok(modified) = meta.modified() else {
            continue;
        };
        let Ok(age) = now.duration_since(modified) else {
            continue;
        };
        if age > ARTIFACT_TTL {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

/// Workspace'e ait temp artifact dizinini döndürür.
///
/// Fiziksel konum `<TMP>/macrocode-artifacts/<workspace-key>/` biçimindedir.
/// Workspace başına ayrı klasör, bir projenin artifact'inin başka bir projeden
/// okunmasını engeller.
fn artifact_dir(root: &str) -> Result<PathBuf, String> {
    let base = super::fs::canonical_root(root)?;
    let temp_base = canonical_temp_root()?;
    let root_dir = ensure_private_dir(&artifact_tmp_root(), &temp_base)?;
    let dir = root_dir.join(workspace_key(&base));
    let canon = ensure_private_dir(&dir, &root_dir)?;
    cleanup_old_artifacts(&canon);
    Ok(canon)
}

fn create_new_artifact_file(path: &Path) -> Result<File, String> {
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options
        .open(path)
        .map_err(|e| err(format!("artifact dosyası oluşturulamadı: {e}")))
}

pub(crate) fn create_artifact_file(root: &str, name: &str) -> Result<(PathBuf, File), String> {
    if !valid_artifact_name(name) {
        return Err(err("geçersiz artifact adı"));
    }
    let dir = artifact_dir(root)?;
    let path = dir.join(name);
    let file = create_new_artifact_file(&path)?;
    Ok((path, file))
}

pub(crate) fn artifact_metadata(
    name: &str,
    path: &Path,
    bytes: u64,
    lines: u64,
    summary: String,
) -> ToolArtifact {
    ToolArtifact {
        id: artifact_id(name),
        path: path.to_string_lossy().into_owned(),
        bytes,
        lines,
        summary,
    }
}

/// Ham tool çıktısını workspace'e ait güvenli temp artifact klasörüne yazar.
/// Faz 4: sync Tauri komutları ana thread'de çalışır; disk yazısı ve özetleme
/// bloklayıcı işçiye alınır (frontend sözleşmesi değişmez).
#[tauri::command]
pub async fn store_tool_output(
    root: String,
    name: String,
    content: String,
) -> Result<ToolArtifact, String> {
    tauri::async_runtime::spawn_blocking(move || {
        store_tool_output_bytes(&root, &name, content.as_bytes(), summarize_text(&content))
    })
    .await
    .map_err(|e| format!("artifact görevi başarısız: {e}"))?
}

/// Eski `.macrocode/tool-outputs` artifact'lerini temp konumuna taşır.
#[tauri::command]
pub async fn migrate_tool_outputs(root: String) -> Result<usize, String> {
    tauri::async_runtime::spawn_blocking(move || migrate_legacy_artifacts(&root))
        .await
        .map_err(|e| format!("artifact migration görevi başarısız: {e}"))?
}

/// Exec de aynı artifact yazıcısını kullanır; ham baytları korur.
pub fn store_tool_output_bytes(
    root: &str,
    name: &str,
    bytes: &[u8],
    summary: String,
) -> Result<ToolArtifact, String> {
    let (path, mut file) = create_artifact_file(root, name)?;
    if let Err(e) = file.write_all(bytes) {
        let _ = std::fs::remove_file(&path);
        return Err(err(format!("artifact yazılamadı: {e}")));
    }
    if let Err(e) = file.flush() {
        let _ = std::fs::remove_file(&path);
        return Err(err(format!("artifact flush edilemedi: {e}")));
    }
    Ok(artifact_metadata(
        name,
        &path,
        bytes.len() as u64,
        line_count_bytes(bytes),
        summary,
    ))
}

/// Orta çıktının model payload'ı: ilk N + son N karakter ve artifact bilgisi.
pub fn shape_medium(raw: &str, artifact: &ToolArtifact) -> String {
    let policy = output_policy();
    let head = take_head(raw, policy.head_chars);
    let tail = take_tail(raw, policy.tail_chars);
    let omitted = char_count(raw)
        .saturating_sub(char_count(head))
        .saturating_sub(char_count(tail));
    format!(
        "[tool output truncated; middle omitted]\n{head}\n[... {omitted} characters omitted; full output at {path} ({bytes} bytes, {lines} lines) ...]\n{tail}\nread_more=read_file(path=\"{path}\", offset=1, limit=200)",
        path = artifact.path,
        bytes = artifact.bytes,
        lines = artifact.lines,
    )
}

/// Hard çıktının model payload'ı: hiçbir ham içerik yok.
pub fn shape_hard(artifact: &ToolArtifact) -> String {
    let summary = one_line(&artifact.summary, output_policy().summary_max_chars);
    format!(
        "[tool output redirected to file; content omitted]\npath={path}\nbytes={bytes}\nlines={lines}\nsummary={summary}\nread_more=read_file(path=\"{path}\", offset=1, limit=200)",
        path = artifact.path,
        bytes = artifact.bytes,
        lines = artifact.lines,
    )
}

/// `read_file` için eski (workspace-relative) artifact yolunu tanır.
pub fn is_tool_output_rel(path: &str) -> bool {
    let normalized = path.trim().replace('\\', "/");
    let mut parts = normalized.split('/');
    matches!(parts.next(), Some(".macrocode"))
        && matches!(parts.next(), Some(OUTPUT_DIR_NAME))
        && parts.next().is_some_and(valid_artifact_name)
        && parts.next().is_none()
}

/// `read_file` için yeni mutlak artifact yolunu tanır.
///
/// Biçim: `<...>/macrocode-artifacts/<workspace-key>/tool-output-*.log`.
/// Asıl güvenlik doğrulaması `resolve_tool_output_path` içinde yapılır; burada
/// yalnızca doğru okuma yoluna yönlendirmek için biçim kontrol edilir.
pub fn is_tool_output_abs(path: &str) -> bool {
    let trimmed = path.trim();
    if !Path::new(trimmed).is_absolute() {
        return false;
    }
    let normalized = trimmed.replace('\\', "/");
    let parts: Vec<&str> = normalized.split('/').collect();
    let Some(index) = parts.iter().rposition(|part| *part == ARTIFACT_TMP_DIR) else {
        return false;
    };
    if index + 3 != parts.len() {
        return false;
    }
    let key = parts[index + 1];
    right_key_shape(key) && valid_artifact_name(parts[index + 2])
}

fn right_key_shape(key: &str) -> bool {
    !key.is_empty()
        && key
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

fn artifact_file_at(dir: &Path, name: &str) -> Result<PathBuf, String> {
    let path = dir.join(name);
    let meta =
        std::fs::symlink_metadata(&path).map_err(|e| err(format!("artifact bulunamadı: {e}")))?;
    if !meta.file_type().is_file() {
        return Err(err("artifact düzenli dosya değil"));
    }
    let canon = path
        .canonicalize()
        .map_err(|e| err(format!("artifact okunamadı: {e}")))?;
    if canon.parent() != Some(dir) {
        return Err(err("artifact dizin dışında"));
    }
    Ok(canon)
}

fn resolve_absolute_artifact(dir: &Path, path: &str) -> Result<PathBuf, String> {
    let candidate = PathBuf::from(path);
    let meta = std::fs::symlink_metadata(&candidate)
        .map_err(|e| err(format!("artifact bulunamadı: {e}")))?;
    if !meta.file_type().is_file() {
        return Err(err("artifact düzenli dosya değil"));
    }
    let canon = candidate
        .canonicalize()
        .map_err(|e| err(format!("artifact okunamadı: {e}")))?;
    if canon.parent() != Some(dir) {
        return Err(err("artifact bu workspace'e ait değil"));
    }
    Ok(canon)
}

/// Artifact dosyasını güvenli biçimde çözer.
///
/// - Mutlak yol: yalnızca bu workspace'in temp artifact dizinindeki dosya.
/// - Eski `.macrocode/tool-outputs/<ad>` yolu: önce yeni temp konumu, yoksa
///   migration öncesi eski workspace konumu.
pub fn resolve_tool_output_path(root: &str, path: &str) -> Result<PathBuf, String> {
    let normalized = path.trim().replace('\\', "/");
    let name = normalized.rsplit('/').next().unwrap_or_default();
    if !valid_artifact_name(name) {
        return Err(err("geçersiz tool output artifact yolu"));
    }

    let dir = artifact_dir(root)?;
    if Path::new(path.trim()).is_absolute() {
        if !is_tool_output_abs(path) {
            return Err(err("geçersiz tool output artifact yolu"));
        }
        return resolve_absolute_artifact(&dir, path.trim());
    }

    if !is_tool_output_rel(path) {
        return Err(err("geçersiz tool output artifact yolu"));
    }
    if let Ok(found) = artifact_file_at(&dir, name) {
        return Ok(found);
    }

    let base = super::fs::canonical_root(root)?;
    let legacy_dir = base.join(".macrocode").join(OUTPUT_DIR_NAME);
    let legacy = legacy_dir
        .canonicalize()
        .map_err(|e| err(format!("artifact bulunamadı: {e}")))?;
    if !legacy.starts_with(&base) {
        return Err(err("artifact workspace dışında"));
    }
    artifact_file_at(&legacy, name)
}

/// Migration öncesi `.macrocode/tool-outputs` dosyalarını temp konumuna taşır.
///
/// İdempotenttir: hedefte aynı ad varsa dokunmaz. `rename` farklı dosya
/// sistemlerinde başarısız olursa kopyala + sil'e düşer. Tek dosya hatası
/// diğerlerini durdurmaz; taşınan sayısı döner.
pub fn migrate_legacy_artifacts(root: &str) -> Result<usize, String> {
    let base = super::fs::canonical_root(root)?;
    let legacy_dir = base.join(".macrocode").join(OUTPUT_DIR_NAME);
    if !legacy_dir.exists() {
        return Ok(0);
    }
    let legacy = legacy_dir
        .canonicalize()
        .map_err(|e| err(format!("artifact dizini okunamadı: {e}")))?;
    if !legacy.starts_with(&base) {
        return Err(err("artifact dizini workspace dışında"));
    }
    let entries =
        std::fs::read_dir(&legacy).map_err(|e| err(format!("artifact dizini okunamadı: {e}")))?;

    let mut sources = Vec::new();
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if !valid_artifact_name(&name) {
            continue;
        }
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        if !file_type.is_file() {
            continue;
        }
        sources.push((name, entry.path()));
    }

    let dest = if sources.is_empty() {
        None
    } else {
        Some(artifact_dir(root)?)
    };
    let mut moved = 0usize;
    if let Some(dest) = dest.as_deref() {
        for (name, source) in sources {
            let target = dest.join(&name);
            if target.exists() {
                continue;
            }
            if std::fs::rename(&source, &target).is_err() {
                if std::fs::copy(&source, &target).is_err() {
                    let _ = std::fs::remove_file(&target);
                    continue;
                }
                if std::fs::remove_file(&source).is_err() {
                    let _ = std::fs::remove_file(&target);
                    continue;
                }
            }
            moved += 1;
        }
    }

    // Yalnızca boşsa silinir; kalan dosyalar legacy fallback ile okunur.
    let _ = std::fs::remove_dir(&legacy);
    Ok(moved)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn test_dir(tag: &str) -> PathBuf {
        std::env::temp_dir().join(format!(
            "macrocode-{tag}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ))
    }

    #[test]
    fn policy_values_are_shared() {
        let p = output_policy();
        assert_eq!(p.soft_max_chars, 12_000);
        assert_eq!(p.head_chars, 4_000);
        assert_eq!(p.tail_chars, 2_000);
        assert_eq!(p.hard_max_bytes, 131_072);
        assert_eq!(p.hard_max_lines, 20_000);
    }

    #[test]
    fn artifact_path_accepts_only_managed_files() {
        assert!(is_tool_output_rel(
            ".macrocode/tool-outputs/tool-output-550e8400-e29b-41d4-a716-446655440000.log"
        ));
        assert!(!is_tool_output_rel(".macrocode/context.md"));
        assert!(!is_tool_output_rel(
            ".macrocode/tool-outputs/../../outside.log"
        ));
        assert!(!is_tool_output_rel("src/a.log"));
        assert!(!is_tool_output_rel(
            ".macrocode/tool-outputs/tool-output-.log"
        ));
        assert!(!is_tool_output_rel(
            ".macrocode/tool-outputs/tool-output-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx.log"
        ));
        let abs = std::env::temp_dir()
            .join(ARTIFACT_TMP_DIR)
            .join("proj-abc123")
            .join("tool-output-550e8400-e29b-41d4-a716-446655440000.log");
        assert!(is_tool_output_abs(&abs.to_string_lossy()));
        assert!(!is_tool_output_abs("/etc/tool-output-abc.log"));
        assert!(!is_tool_output_abs(
            ".macrocode/tool-outputs/tool-output-abc.log"
        ));
    }

    #[tokio::test]
    async fn store_tool_output_writes_exact_content_with_safe_permissions() {
        let base = test_dir("artifact-test");
        std::fs::create_dir_all(&base).unwrap();
        let root = base.to_string_lossy().to_string();
        let content = "ilk satır\n😀 son satır\n";
        let artifact = store_tool_output(
            root.clone(),
            "tool-output-store-test.log".to_string(),
            content.to_string(),
        )
        .await
        .expect("artifact yazılmalı");

        assert!(Path::new(&artifact.path).is_absolute());
        assert!(artifact.path.contains(ARTIFACT_TMP_DIR));
        assert_eq!(artifact.bytes, content.as_bytes().len() as u64);
        assert_eq!(artifact.lines, 2);
        assert!(artifact.summary.contains("ilk satır"));
        assert!(artifact.summary.contains("son satır"));
        let artifact_file = resolve_tool_output_path(&root, &artifact.path).unwrap();
        let written = std::fs::read_to_string(&artifact_file).unwrap();
        assert_eq!(written, content);

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let file_mode = std::fs::metadata(&artifact_file)
                .unwrap()
                .permissions()
                .mode()
                & 0o777;
            let dir_mode = std::fs::metadata(artifact_file.parent().unwrap())
                .unwrap()
                .permissions()
                .mode()
                & 0o777;
            assert_eq!(file_mode, 0o600);
            assert_eq!(dir_mode, 0o700);
        }

        assert!(
            store_tool_output(root.clone(), "../outside.log".to_string(), "x".to_string(),)
                .await
                .is_err()
        );
        let _ = std::fs::remove_dir_all(artifact_dir(&root).unwrap());
        let _ = std::fs::remove_dir_all(base);
    }

    #[test]
    fn absolute_artifact_outside_workspace_dir_is_rejected() {
        let base = test_dir("artifact-abs-outside-root");
        let outside = test_dir("artifact-abs-outside");
        std::fs::create_dir_all(&base).unwrap();
        std::fs::create_dir_all(&outside).unwrap();
        let foreign = outside.join("tool-output-foreign.log");
        std::fs::write(&foreign, "gizli\n").unwrap();

        let root = base.to_string_lossy().to_string();
        assert!(resolve_tool_output_path(&root, &foreign.to_string_lossy()).is_err());

        let _ = std::fs::remove_dir_all(artifact_dir(&root).unwrap());
        let _ = std::fs::remove_dir_all(base);
        let _ = std::fs::remove_dir_all(outside);
    }

    #[test]
    fn legacy_artifacts_migrate_to_temp() {
        let base = test_dir("artifact-migrate");
        let legacy = base.join(".macrocode").join(OUTPUT_DIR_NAME);
        std::fs::create_dir_all(&legacy).unwrap();
        let name = "tool-output-legacy-test.log";
        std::fs::write(legacy.join(name), "eski içerik\n").unwrap();
        let root = base.to_string_lossy().to_string();

        assert_eq!(migrate_legacy_artifacts(&root).unwrap(), 1);
        assert!(!legacy.join(name).exists());
        assert_eq!(migrate_legacy_artifacts(&root).unwrap(), 0);

        let resolved =
            resolve_tool_output_path(&root, &format!(".macrocode/tool-outputs/{name}")).unwrap();
        assert_eq!(std::fs::read_to_string(&resolved).unwrap(), "eski içerik\n");
        assert!(resolved.starts_with(
            std::env::temp_dir()
                .canonicalize()
                .unwrap()
                .join(ARTIFACT_TMP_DIR)
        ));

        let _ = std::fs::remove_dir_all(artifact_dir(&root).unwrap());
        let _ = std::fs::remove_dir_all(base);
    }

    #[test]
    fn medium_shape_keeps_head_and_tail() {
        let raw = format!("{}MIDDLE{}", "a".repeat(6_000), "z".repeat(6_000));
        let artifact = ToolArtifact {
            id: "tool-output-test".to_string(),
            path: ".macrocode/tool-outputs/tool-output-test.log".to_string(),
            bytes: raw.len() as u64,
            lines: 1,
            summary: "test".to_string(),
        };
        let shaped = shape_medium(&raw, &artifact);
        assert!(shaped.contains("tool output truncated"));
        assert!(shaped.contains("read_more=read_file"));
        assert!(!shaped.contains("MIDDLE"));
    }
}
