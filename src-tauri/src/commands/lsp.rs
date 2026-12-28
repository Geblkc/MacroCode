//! Faz 2 — LSP istemcisi (dil sunucusu entegrasyonu).
//!
//! WebView dil sunucusu başlatamaz; bu modül Tauri tarafında **stdio** üzerinden
//! LSP (JSON-RPC 2.0) konuşur. Sunucular yalnızca sabit yerleşik kayıt
//! defterinden başlatılır (workspace'ten komut okunmaz). Her `(kök, sunucu)`
//! çifti için tek süreç tutulur; app kapanışında hepsi öldürülür.
//!
//! Kapsam (MVP): `initialize`, `textDocument/didOpen|didChange`,
//! `publishDiagnostics`, `textDocument/definition`, `textDocument/references`,
//! `textDocument/hover`. Sunucudan gelen istekler (configuration, registerCapability,
//! workDoneProgress) asgari düzeyde yanıtlanır; aksi hâlde bazı sunucular askıda kalır.

use super::fs::{canonical_root, resolve_rooted};
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicI64, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::State;
use tokio::io::{AsyncBufRead, AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, ChildStdout};
use tokio::sync::{oneshot, Mutex as AsyncMutex};
use url::Url;

/// `%XX` yüzde kodlamasını UTF-8 metne çözer.
///
/// `url` kütüphanesinin `percent_encoding` modülü bu versiyonda dışa açık
/// olmadığı için ve URI yollarında boşluk/Unicode karakter bulunabildiği için
/// küçük, doğrudan bir çözücü kullanıyoruz (harici bağımlılık eklenmez).
fn percent_decode_utf8(raw: &str) -> Option<String> {
    fn hex(byte: u8) -> Option<u8> {
        match byte {
            b'0'..=b'9' => Some(byte - b'0'),
            b'a'..=b'f' => Some(byte - b'a' + 10),
            b'A'..=b'F' => Some(byte - b'A' + 10),
            _ => None,
        }
    }
    let bytes = raw.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hi = hex(bytes[i + 1])?;
            let lo = hex(bytes[i + 2])?;
            out.push(hi * 16 + lo);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

const MAX_MESSAGE_BYTES: usize = 16 * 1024 * 1024;
const MAX_OPEN_FILE_BYTES: u64 = 2 * 1024 * 1024;
const INIT_TIMEOUT: Duration = Duration::from_secs(20);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(10);
const DEFAULT_DIAG_WAIT_MS: u64 = 5_000;
const MAX_DIAG_WAIT_MS: u64 = 30_000;
const MAX_CLIENTS: usize = 6;
/// Boşta sunucu süpürme eşiği: bu süre istek almamış istemci kapatılır
/// (tsserver / rust-analyzer yüzlerce MB tutar; kullanıcı bir kez tetikleyip
/// uygulamayı açık bırakınca süreç sonuna kadar RAM'de kalıyordu).
const IDLE_TIMEOUT_MS: u64 = 10 * 60 * 1000;
/// Faz 10 — arka plan süpürme aralığı (sn). Eskiden `sweep_idle` yalnız yeni
/// LSP isteğinde çalışıyordu; kullanıcı bir daha LSP çağırmazsa boşta sunucu
/// uygulama kapanana kadar RAM'de kalıyordu.
pub(crate) const IDLE_SWEEP_INTERVAL_SECS: u64 = 60;

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn err(msg: impl Into<String>) -> String {
    msg.into()
}

/// O7/M3 ile aynı yaklaşım: çocuk sürece ebeveyn ortamı sızdırılmaz.
const ENV_PASSLIST: [&str; 14] = [
    "PATH",
    "HOME",
    "LANG",
    "LC_ALL",
    "TMPDIR",
    "USER",
    "USERNAME",
    "SHELL",
    "TERM",
    "COMSPEC",
    "SYSTEMROOT",
    "WINDIR",
    "APPDATA",
    "LOCALAPPDATA",
];

struct ServerSpec {
    id: &'static str,
    command: &'static str,
    args: &'static [&'static str],
    extensions: &'static [&'static str],
    install_hint: &'static str,
}

/// Yerleşik dil sunucusu kayıt defteri. Yalnız bu komutlar başlatılabilir;
/// workspace içinden gelen hiçbir yol/komut kullanılmaz.
const SERVERS: &[ServerSpec] = &[
    ServerSpec {
        id: "typescript",
        command: "typescript-language-server",
        args: &["--stdio"],
        extensions: &["ts", "tsx", "js", "jsx", "mjs", "cjs", "mts", "cts"],
        install_hint: "npm i -g typescript typescript-language-server",
    },
    ServerSpec {
        id: "rust",
        command: "rust-analyzer",
        args: &[],
        extensions: &["rs"],
        install_hint: "rustup component add rust-analyzer",
    },
    ServerSpec {
        id: "python",
        command: "pyright-langserver",
        args: &["--stdio"],
        extensions: &["py", "pyi"],
        install_hint: "npm i -g pyright",
    },
    ServerSpec {
        id: "go",
        command: "gopls",
        args: &[],
        extensions: &["go"],
        install_hint: "go install golang.org/x/tools/gopls@latest",
    },
    ServerSpec {
        id: "clangd",
        command: "clangd",
        args: &[],
        extensions: &["c", "cc", "cpp", "cxx", "h", "hh", "hpp", "hxx"],
        install_hint: "kurulum paket yöneticisinden clangd",
    },
    ServerSpec {
        id: "json",
        command: "vscode-json-language-server",
        args: &["--stdio"],
        extensions: &["json", "jsonc"],
        install_hint: "npm i -g vscode-langservers-extracted",
    },
    ServerSpec {
        id: "yaml",
        command: "yaml-language-server",
        args: &["--stdio"],
        extensions: &["yaml", "yml"],
        install_hint: "npm i -g yaml-language-server",
    },
    ServerSpec {
        id: "bash",
        command: "bash-language-server",
        args: &["start"],
        extensions: &["sh", "bash", "zsh"],
        install_hint: "npm i -g bash-language-server",
    },
    ServerSpec {
        id: "toml",
        command: "taplo",
        args: &["lsp", "stdio"],
        extensions: &["toml"],
        install_hint: "cargo install taplo-cli --locked",
    },
    ServerSpec {
        id: "lua",
        command: "lua-language-server",
        args: &[],
        extensions: &["lua"],
        install_hint: "kurulum paket yöneticisinden lua-language-server",
    },
];

fn spec_for_ext(ext: &str) -> Option<&'static ServerSpec> {
    let ext = ext.to_ascii_lowercase();
    SERVERS
        .iter()
        .find(|s| s.extensions.iter().any(|e| *e == ext))
}

fn spec_for_path(path: &Path) -> Option<(&'static ServerSpec, &'static str)> {
    let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("");
    let spec = spec_for_ext(ext)?;
    Some((spec, language_id(ext)))
}

/// LSP `languageId` alanı (sunuculara ipucu; uzantıya göre).
fn language_id(ext: &str) -> &'static str {
    match ext.to_ascii_lowercase().as_str() {
        "ts" | "mts" | "cts" => "typescript",
        "tsx" => "typescriptreact",
        "js" | "mjs" | "cjs" => "javascript",
        "jsx" => "javascriptreact",
        "rs" => "rust",
        "py" | "pyi" => "python",
        "go" => "go",
        "c" | "h" => "c",
        "cc" | "cpp" | "cxx" | "hh" | "hpp" | "hxx" => "cpp",
        "json" | "jsonc" => "json",
        "yaml" | "yml" => "yaml",
        "sh" | "bash" | "zsh" => "shellscript",
        "toml" => "toml",
        "lua" => "lua",
        _ => "plaintext",
    }
}

fn command_on_path(cmd: &str) -> bool {
    let Some(paths) = std::env::var_os("PATH") else {
        return false;
    };
    for dir in std::env::split_paths(&paths) {
        let candidate = dir.join(cmd);
        if candidate.is_file() {
            return true;
        }
        #[cfg(windows)]
        for ext in [".exe", ".cmd", ".bat"] {
            if dir.join(format!("{cmd}{ext}")).is_file() {
                return true;
            }
        }
    }
    false
}

struct DiagState {
    items: Value,
    seq: u64,
}

/// Okuma döngüsü ve istek/yanıt eşleştirmesinin paylaştığı durum.
struct LspShared {
    root_uri: String,
    pending: AsyncMutex<HashMap<i64, oneshot::Sender<Result<Value, String>>>>,
    writer: AsyncMutex<ChildStdin>,
    diagnostics: AsyncMutex<HashMap<String, DiagState>>,
    diag_counter: AtomicU64,
}

pub struct LspClient {
    spec: &'static ServerSpec,
    shared: Arc<LspShared>,
    child: AsyncMutex<Child>,
    next_id: AtomicI64,
    initialized: AtomicBool,
    init_lock: AsyncMutex<()>,
    /// uri → (sürüm, içerik karması)
    open_docs: AsyncMutex<HashMap<String, (i64, u64)>>,
    /// Son istek zamanı (epoch ms). Boşta kalan sunucuları süpürmek için.
    last_used: AtomicU64,
}

impl LspClient {
    async fn send(&self, message: Value) -> Result<(), String> {
        // Sunucu stdin'i okumayı durdurursa boru dolabilir; yazmayı sınırla.
        match tokio::time::timeout(REQUEST_TIMEOUT, send_message(&self.shared, message)).await {
            Ok(result) => result,
            Err(_) => Err(err("LSP: yazma zaman aşımı")),
        }
    }

    async fn request(
        &self,
        method: &str,
        params: Value,
        timeout: Duration,
    ) -> Result<Value, String> {
        self.last_used.store(now_ms(), Ordering::Relaxed);
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = oneshot::channel();
        self.shared.pending.lock().await.insert(id, tx);
        let msg = json!({
            "jsonrpc": "2.0",
            "id": id,
            "method": method,
            "params": params,
        });
        if let Err(e) = self.send(msg).await {
            self.shared.pending.lock().await.remove(&id);
            return Err(e);
        }
        match tokio::time::timeout(timeout, rx).await {
            Ok(Ok(result)) => result,
            Ok(Err(_)) => Err(err("LSP yanıtı düştü")),
            Err(_) => {
                self.shared.pending.lock().await.remove(&id);
                Err(err(format!("LSP isteği zaman aşımı: {method}")))
            }
        }
    }

    async fn notify(&self, method: &str, params: Value) -> Result<(), String> {
        self.send(json!({
            "jsonrpc": "2.0",
            "method": method,
            "params": params,
        }))
        .await
    }

    async fn ensure_initialized(&self, root: &Path) -> Result<(), String> {
        if self.initialized.load(Ordering::Relaxed) {
            return Ok(());
        }
        let _guard = self.init_lock.lock().await;
        if self.initialized.load(Ordering::Relaxed) {
            return Ok(());
        }
        let root_uri = Url::from_directory_path(root)
            .map_err(|_| err("LSP: kök yolu URI'ye çevrilemedi"))?
            .to_string();
        let params = json!({
            "processId": std::process::id(),
            "clientInfo": { "name": "MacroCode", "version": env!("CARGO_PKG_VERSION") },
            "rootUri": root_uri,
            "rootPath": root.to_string_lossy(),
            "workspaceFolders": [{ "uri": root_uri, "name": "workspace" }],
            "capabilities": {
                "workspace": {
                    "workspaceFolders": true,
                    "configuration": true
                },
                "textDocument": {
                    "synchronization": { "dynamicRegistration": false },
                    "definition": { "linkSupport": false },
                    "references": {},
                    "hover": { "contentFormat": ["markdown", "plaintext"] },
                    "publishDiagnostics": { "relatedInformation": false }
                }
            },
            "initializationOptions": null
        });
        let _caps = self
            .request("initialize", params, INIT_TIMEOUT)
            .await
            .map_err(|e| {
                err(format!(
                    "LSP başlatılamadı ({}): {e} · kurulum: {}",
                    self.spec.id, self.spec.install_hint
                ))
            })?;
        self.notify("initialized", json!({})).await?;
        self.initialized.store(true, Ordering::Relaxed);
        Ok(())
    }

    async fn diag_seq(&self, uri: &str) -> u64 {
        self.shared
            .diagnostics
            .lock()
            .await
            .get(uri)
            .map(|d| d.seq)
            .unwrap_or(0)
    }

    async fn wait_diagnostics(&self, uri: &str, since: u64, timeout: Duration) -> bool {
        let start = std::time::Instant::now();
        loop {
            if self.diag_seq(uri).await > since {
                return true;
            }
            if start.elapsed() >= timeout {
                return false;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    }

    /// Belgeyi sunucuya senkronize eder; `changed` yeni bir didOpen/didChange
    /// gönderildiğini, `seq_before` ise değişiklikten önceki tanılama sayacını
    /// belirtir.
    async fn ensure_open(&self, _root: &Path, full: &Path) -> Result<OpenedDoc, String> {
        let meta = tokio::fs::metadata(full)
            .await
            .map_err(|e| err(format!("LSP: dosya okunamadı: {e}")))?;
        if !meta.is_file() {
            return Err(err("LSP: yalnızca dosyalar için çalışır"));
        }
        if meta.len() > MAX_OPEN_FILE_BYTES {
            return Err(err("LSP: dosya çok büyük (2MB+)"));
        }
        let content = tokio::fs::read_to_string(full)
            .await
            .map_err(|e| err(format!("LSP: dosya okunamadı: {e}")))?;
        let uri = Url::from_file_path(full)
            .map_err(|_| err("LSP: dosya yolu URI'ye çevrilemedi"))?
            .to_string();
        let hash = content_hash(&content);
        let language = language_id(full.extension().and_then(|e| e.to_str()).unwrap_or(""));
        let seq_before = self.diag_seq(&uri).await;

        // Kilit yalnızca kısa okuma için tutulur; `didOpen/didChange` I/O'su
        // kilit dışında yapılır (async kilit + I/O çakışmasını önler).
        let existing = {
            let docs = self.open_docs.lock().await;
            docs.get(&uri).copied()
        };
        let changed = match existing {
            None => {
                self.notify(
                    "textDocument/didOpen",
                    json!({
                        "textDocument": {
                            "uri": uri,
                            "languageId": language,
                            "version": 1,
                            "text": content,
                        }
                    }),
                )
                .await?;
                self.open_docs.lock().await.insert(uri.clone(), (1, hash));
                true
            }
            Some((version, old_hash)) if old_hash != hash => {
                let next = version + 1;
                self.notify(
                    "textDocument/didChange",
                    json!({
                        "textDocument": { "uri": uri, "version": next },
                        "contentChanges": [{ "text": content }],
                    }),
                )
                .await?;
                self.open_docs
                    .lock()
                    .await
                    .insert(uri.clone(), (next, hash));
                true
            }
            _ => false,
        };
        Ok(OpenedDoc {
            uri,
            content,
            changed,
            seq_before,
        })
    }

    async fn kill(&self) {
        let mut child = self.child.lock().await;
        let _ = child.start_kill();
        let _ = child.wait().await;
    }
}

struct OpenedDoc {
    uri: String,
    content: String,
    changed: bool,
    seq_before: u64,
}

fn content_hash(content: &str) -> u64 {
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    content.hash(&mut hasher);
    hasher.finish()
}

async fn send_message(shared: &LspShared, message: Value) -> Result<(), String> {
    let body =
        serde_json::to_vec(&message).map_err(|e| err(format!("LSP: serileştirilemedi: {e}")))?;
    if body.len() > MAX_MESSAGE_BYTES {
        return Err(err("LSP: mesaj boyutu sınırı aşıldı"));
    }
    let header = format!("Content-Length: {}\r\n\r\n", body.len());
    let mut writer = shared.writer.lock().await;
    writer
        .write_all(header.as_bytes())
        .await
        .map_err(|e| err(format!("LSP: yazılamadı: {e}")))?;
    writer
        .write_all(&body)
        .await
        .map_err(|e| err(format!("LSP: yazılamadı: {e}")))?;
    writer
        .flush()
        .await
        .map_err(|e| err(format!("LSP: yazılamadı: {e}")))?;
    Ok(())
}

/// Tek bir LSP iletisini (başlık + gövde) okur. Akış kapanırsa `None`.
async fn read_message<R: AsyncBufRead + Unpin>(reader: &mut R) -> Result<Option<Value>, String> {
    let mut content_length: Option<usize> = None;
    let mut header_lines = 0usize;
    loop {
        header_lines += 1;
        if header_lines > 64 {
            return Err(err("LSP: başlık satırı sınırı aşıldı"));
        }
        let mut line = String::new();
        let n = reader
            .read_line(&mut line)
            .await
            .map_err(|e| err(format!("LSP: okunamadı: {e}")))?;
        if n == 0 {
            return Ok(None);
        }
        let trimmed = line.trim_end_matches(['\r', '\n']);
        if trimmed.is_empty() {
            break;
        }
        let lower = trimmed.to_ascii_lowercase();
        if let Some(rest) = lower.strip_prefix("content-length:") {
            let len: usize = rest
                .trim()
                .parse()
                .map_err(|_| err("LSP: geçersiz Content-Length"))?;
            content_length = Some(len);
        }
    }
    let len = content_length.ok_or_else(|| err("LSP: Content-Length başlığı yok"))?;
    if len > MAX_MESSAGE_BYTES {
        return Err(err("LSP: gelen mesaj boyutu sınırı aşıldı"));
    }
    let mut buf = vec![0u8; len];
    reader
        .read_exact(&mut buf)
        .await
        .map_err(|e| err(format!("LSP: gövde okunamadı: {e}")))?;
    let value: Value =
        serde_json::from_slice(&buf).map_err(|e| err(format!("LSP: geçersiz JSON: {e}")))?;
    Ok(Some(value))
}

async fn read_loop(shared: Arc<LspShared>, stdout: ChildStdout) {
    let mut reader = BufReader::new(stdout);
    loop {
        match read_message(&mut reader).await {
            Ok(Some(message)) => handle_message(&shared, message).await,
            Ok(None) => break,
            Err(_) => break,
        }
    }
    // Sunucu kapandı: bekleyen istekleri hata ile uyandır.
    let mut pending = shared.pending.lock().await;
    for (_, tx) in pending.drain() {
        let _ = tx.send(Err(err("LSP sunucusu kapandı")));
    }
}

async fn handle_message(shared: &LspShared, message: Value) {
    if let Some(method) = message.get("method").and_then(Value::as_str) {
        if let Some(id) = message.get("id") {
            // Sunucudan gelen istek: asgari yanıtlar (aksi hâlde bazı sunucular askıda kalır).
            let result = match method {
                "workspace/configuration" => {
                    let n = message
                        .pointer("/params/items")
                        .and_then(Value::as_array)
                        .map(|a| a.len())
                        .unwrap_or(0);
                    Value::Array(vec![Value::Null; n])
                }
                "workspace/workspaceFolders" => json!([
                    { "uri": shared.root_uri, "name": "workspace" }
                ]),
                "workspace/applyEdit" => json!({ "applied": false }),
                _ => Value::Null,
            };
            let _ = send_message(
                shared,
                json!({ "jsonrpc": "2.0", "id": id, "result": result }),
            )
            .await;
        } else if method == "textDocument/publishDiagnostics" {
            let Some(params) = message.get("params") else {
                return;
            };
            let Some(uri) = params.get("uri").and_then(Value::as_str) else {
                return;
            };
            let items = params
                .get("diagnostics")
                .cloned()
                .unwrap_or_else(|| Value::Array(vec![]));
            let seq = shared.diag_counter.fetch_add(1, Ordering::Relaxed) + 1;
            shared
                .diagnostics
                .lock()
                .await
                .insert(uri.to_string(), DiagState { items, seq });
        }
        return;
    }

    // Yanıt: id ile bekleyen isteği eşleştir.
    if let Some(id) = message.get("id").and_then(Value::as_i64) {
        if let Some(tx) = shared.pending.lock().await.remove(&id) {
            let result = if let Some(problem) = message.get("error") {
                let msg = problem
                    .get("message")
                    .and_then(Value::as_str)
                    .unwrap_or("bilinmeyen hata");
                Err(err(format!("LSP hatası: {msg}")))
            } else {
                Ok(message.get("result").cloned().unwrap_or(Value::Null))
            };
            let _ = tx.send(result);
        }
    }
}

/// UTF-16 code unit konumunu 0-tabanlı karakter indeksine çevirir.
fn utf16_to_char(line: &str, utf16: u64) -> usize {
    let mut acc = 0u64;
    let mut count = 0usize;
    for ch in line.chars() {
        if acc >= utf16 {
            break;
        }
        acc += ch.len_utf16() as u64;
        count += 1;
    }
    count
}

/// 1-tabanlı karakter sütununu UTF-16 code unit konumuna çevirir.
fn char_to_utf16(line: &str, column_1based: u64) -> u64 {
    let target = column_1based.saturating_sub(1);
    let mut acc = 0u64;
    for (count, ch) in line.chars().enumerate() {
        if count as u64 >= target {
            break;
        }
        acc += ch.len_utf16() as u64;
    }
    acc
}

fn line_text<'a>(lines: &'a [&'a str], index: u64) -> &'a str {
    lines.get(index as usize).copied().unwrap_or("")
}

fn position_from_line_col(lines: &[&str], line_1based: u64, column_1based: u64) -> Value {
    let line0 = line_1based.saturating_sub(1);
    let text = line_text(lines, line0);
    json!({
        "line": line0,
        "character": char_to_utf16(text, column_1based),
    })
}

/// `file://` URI'sini dosya yoluna çevirir.
///
/// Windows'ta `url::Url::to_file_path()` yalnızca sürücü harfi taşıyan
/// (`file:///C:/...`) yollar için çalışır; sürücüsüz mutlak yollarda
/// (`file:///tmp/root/a.rs`) hata döner. Böyle URI'ler (testler ve sürücüsüz
/// kurtarma yolları için) URL'nin yol kısmından çözümlenir — böylece aynı test
/// Linux ve Windows'ta aynı sonucu verir.
///
/// Önemli: sürücü harfi yoksa yol **köklü** kalmalıdır. Baştaki `/` koşulsuz
/// atılırsa yol göreli olur ve `rel_path` içinde kök ile karşılaştırılamaz
/// (`strip_prefix` hata verir) — konumlar sessizce düşer.
fn uri_to_path(url: &Url) -> Option<PathBuf> {
    if let Ok(path) = url.to_file_path() {
        return Some(path);
    }
    let decoded = percent_decode_utf8(url.path())?;
    let rest = decoded.strip_prefix('/').unwrap_or(&decoded);
    let bytes = rest.as_bytes();
    let has_drive = bytes.len() >= 2 && bytes[1] == b':' && bytes[0].is_ascii_alphabetic();
    if has_drive {
        // Windows sürücü yolu: `/C:/root/a.rs` → `C:/root/a.rs`.
        return Some(PathBuf::from(rest));
    }
    if decoded.starts_with('/') {
        // Sürücüsüz mutlak yol: kök korunur.
        return Some(PathBuf::from(&decoded));
    }
    // file URI yolları daima mutlaktır; güvenli ayrıştırma için kök eklenir.
    Some(PathBuf::from(format!("/{decoded}")))
}

fn rel_path(root: &Path, uri: &str) -> Option<String> {
    let url = Url::parse(uri).ok()?;
    let path = uri_to_path(&url)?;
    // Var olan dosyada symlink kaçışına karşı canonicalize; yoksa yol gösterimi
    // için ham yolu kullan (tanılama konumu yalnızca görüntüleme amaçlıdır).
    let path = path.canonicalize().unwrap_or(path);
    let rel = path.strip_prefix(root).ok()?;
    Some(rel.to_string_lossy().replace('\\', "/"))
}

#[derive(Debug, Serialize, Clone)]
pub struct LspLocation {
    pub path: String,
    pub line: u64,
    pub column: u64,
    pub end_line: u64,
    pub end_column: u64,
}

#[derive(Debug, Serialize, Clone)]
pub struct LspDiagnostic {
    pub path: String,
    pub line: u64,
    pub column: u64,
    pub end_line: u64,
    pub end_column: u64,
    pub severity: String,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub source: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub code: Option<String>,
}

fn severity_name(value: Option<u64>) -> &'static str {
    match value {
        Some(1) => "error",
        Some(2) => "warning",
        Some(3) => "info",
        Some(4) => "hint",
        _ => "info",
    }
}

fn range_to_out(
    root: &Path,
    uri: &str,
    lines: &[&str],
    range: &Value,
) -> Option<(String, u64, u64, u64, u64)> {
    let path = rel_path(root, uri)?;
    let start = range.get("start")?;
    let end = range.get("end")?;
    let start_line = start.get("line")?.as_u64()?;
    let start_char = start.get("character")?.as_u64()?;
    let end_line = end.get("line")?.as_u64()?;
    let end_char = end.get("character")?.as_u64()?;
    let start_col = utf16_to_char(line_text(lines, start_line), start_char) as u64 + 1;
    let end_col = utf16_to_char(line_text(lines, end_line), end_char) as u64 + 1;
    Some((path, start_line + 1, start_col, end_line + 1, end_col))
}

fn normalize_locations(root: &Path, lines: &[&str], value: &Value) -> Vec<LspLocation> {
    let mut out = Vec::new();
    match value {
        Value::Array(items) => {
            for item in items {
                push_location(&mut out, root, lines, item);
            }
        }
        Value::Object(_) => push_location(&mut out, root, lines, value),
        _ => {}
    }
    out
}

fn push_location(out: &mut Vec<LspLocation>, root: &Path, lines: &[&str], item: &Value) {
    let Some((uri, range)) = collect_location(item) else {
        return;
    };
    if let Some((path, line, column, end_line, end_column)) = range_to_out(root, uri, lines, range)
    {
        out.push(LspLocation {
            path,
            line,
            column,
            end_line,
            end_column,
        });
    }
}

/// `Location` veya `LocationLink` biçiminden (uri, range) çıkarır.
fn collect_location(item: &Value) -> Option<(&str, &Value)> {
    if let (Some(uri), Some(range)) = (item.get("uri").and_then(Value::as_str), item.get("range")) {
        return Some((uri, range));
    }
    // LocationLink
    let uri = item.get("targetUri").and_then(Value::as_str)?;
    let range = item
        .get("targetSelectionRange")
        .or_else(|| item.get("targetRange"))?;
    Some((uri, range))
}

fn hover_text(contents: &Value) -> String {
    match contents {
        Value::String(s) => s.clone(),
        Value::Array(items) => items
            .iter()
            .map(hover_text)
            .filter(|s| !s.trim().is_empty())
            .collect::<Vec<_>>()
            .join("\n"),
        Value::Object(map) => map
            .get("value")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string(),
        _ => String::new(),
    }
}

async fn spawn_client(root: &Path, spec: &'static ServerSpec) -> Result<Arc<LspClient>, String> {
    let mut cmd = tokio::process::Command::new(spec.command);
    cmd.args(spec.args)
        .current_dir(root)
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null())
        .kill_on_drop(true);
    cmd.env_clear();
    for key in ENV_PASSLIST {
        if let Ok(value) = std::env::var(key) {
            cmd.env(key, value);
        }
    }
    let mut child = cmd.spawn().map_err(|e| {
        err(format!(
            "LSP sunucusu başlatılamadı: {} ({e}) · kurulum: {}",
            spec.command, spec.install_hint
        ))
    })?;
    let writer = child
        .stdin
        .take()
        .ok_or_else(|| err("LSP: stdin açılamadı"))?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| err("LSP: stdout açılamadı"))?;
    let root_uri = Url::from_directory_path(root)
        .map_err(|_| err("LSP: kök yolu URI'ye çevrilemedi"))?
        .to_string();
    let shared = Arc::new(LspShared {
        root_uri,
        pending: AsyncMutex::new(HashMap::new()),
        writer: AsyncMutex::new(writer),
        diagnostics: AsyncMutex::new(HashMap::new()),
        diag_counter: AtomicU64::new(0),
    });
    tokio::spawn(read_loop(shared.clone(), stdout));
    let client = Arc::new(LspClient {
        spec,
        shared,
        child: AsyncMutex::new(child),
        next_id: AtomicI64::new(1),
        initialized: AtomicBool::new(false),
        init_lock: AsyncMutex::new(()),
        open_docs: AsyncMutex::new(HashMap::new()),
        last_used: AtomicU64::new(now_ms()),
    });
    if let Err(e) = client.ensure_initialized(root).await {
        client.kill().await;
        return Err(e);
    }
    Ok(client)
}

#[derive(Default)]
pub struct LspState {
    clients: Mutex<HashMap<String, Arc<LspClient>>>,
}

impl LspState {
    fn key(root: &Path, spec: &ServerSpec) -> String {
        format!("{}::{}", root.to_string_lossy(), spec.id)
    }

    /// Boşta kalan istemcileri kapatır (son istek `IDLE_TIMEOUT_MS`'ten eski).
    /// `skip_key` mevcut isteğin anahtarıdır — kullanılmakta olanı asla seçmez.
    /// Arka plan süpürücüsü boş string geçer (hiçbir anahtarla eşleşmez).
    pub(crate) async fn sweep_idle(&self, skip_key: &str) {
        let now = now_ms();
        let stale: Vec<Arc<LspClient>> = {
            let mut map = self.clients.lock().unwrap();
            let keys: Vec<String> = map
                .iter()
                .filter(|(k, c)| {
                    k.as_str() != skip_key
                        && now.saturating_sub(c.last_used.load(Ordering::Relaxed)) > IDLE_TIMEOUT_MS
                })
                .map(|(k, _)| k.clone())
                .collect();
            keys.iter().filter_map(|k| map.remove(k)).collect()
        };
        for client in stale {
            client.kill().await;
        }
    }

    async fn client_for(
        &self,
        root: &Path,
        spec: &'static ServerSpec,
    ) -> Result<Arc<LspClient>, String> {
        let key = Self::key(root, spec);
        // Boşta süpürme: yeni sunucu başlatmadan önce eskiyeni kapat.
        self.sweep_idle(&key).await;
        let prefix = format!("{}::", root.to_string_lossy());
        let evicted = {
            let mut map = self.clients.lock().unwrap();
            if let Some(client) = map.get(&key).cloned() {
                client.last_used.store(now_ms(), Ordering::Relaxed);
                return Ok(client);
            }
            // Sınır: önce **başka köklere** ait sunucuları boşalt (workspace
            // değişimi); aynı kökün sunucuları açık oturumda korunur.
            let mut evicted = Vec::new();
            if map.len() >= MAX_CLIENTS {
                let stale: Vec<String> = map
                    .keys()
                    .filter(|k| !k.starts_with(&prefix))
                    .cloned()
                    .collect();
                for stale_key in stale {
                    if map.len() < MAX_CLIENTS {
                        break;
                    }
                    if let Some(client) = map.remove(&stale_key) {
                        evicted.push(client);
                    }
                }
            }
            if map.len() >= MAX_CLIENTS {
                return Err(err(format!(
                    "LSP: eşzamanlı sunucu sınırı dolu ({MAX_CLIENTS}) · uygulamayı yeniden başlatın"
                )));
            }
            evicted
        };
        for client in evicted {
            client.kill().await;
        }
        let client = spawn_client(root, spec).await?;
        // Yarış: başka bir çağrı aynı anda başlatmış olabilir. Kilit await
        // boyunca tutulmaz (std::sync::MutexGuard future'ı Send yapmaz).
        let existing = {
            let mut map = self.clients.lock().unwrap();
            if let Some(existing) = map.get(&key).cloned() {
                Some(existing)
            } else {
                map.insert(key, client.clone());
                None
            }
        };
        if let Some(existing) = existing {
            client.kill().await;
            return Ok(existing);
        }
        Ok(client)
    }

    fn remove_root(&self, root: &Path) {
        let prefix = format!("{}::", root.to_string_lossy());
        let mut map = self.clients.lock().unwrap();
        let keys: Vec<String> = map
            .keys()
            .filter(|k| k.starts_with(&prefix))
            .cloned()
            .collect();
        for key in keys {
            if let Some(client) = map.remove(&key) {
                if let Ok(mut child) = client.child.try_lock() {
                    let _ = child.start_kill();
                }
            }
        }
    }

    /// App çıkışında çağrılır (bloklamaz; `kill_on_drop` drop'ta da öldürür).
    pub fn kill_all(&self) {
        let mut map = self.clients.lock().unwrap();
        for (_, client) in map.drain() {
            if let Ok(mut child) = client.child.try_lock() {
                let _ = child.start_kill();
            }
        }
    }
}

fn prepare(
    root: &str,
    path: &str,
) -> Result<(PathBuf, PathBuf, &'static ServerSpec, String), String> {
    let base = canonical_root(root)?;
    let full = resolve_rooted(root, path)?;
    let (spec, _) = spec_for_path(&full).ok_or_else(|| {
        err(format!(
            "LSP: bu dosya türü için tanımlı sunucu yok: {}",
            path
        ))
    })?;
    let rel = full
        .strip_prefix(&base)
        .map(|p| p.to_string_lossy().replace('\\', "/"))
        .unwrap_or_else(|_| path.replace('\\', "/"));
    Ok((base, full, spec, rel))
}

fn split_lines(content: &str) -> Vec<&str> {
    content.split('\n').collect()
}

fn parse_u64_arg(value: Option<u64>, default: u64) -> u64 {
    value.unwrap_or(default)
}

#[derive(Debug, Serialize)]
pub struct LspStatus {
    pub available: bool,
    pub server: String,
    pub command: String,
    pub language: String,
    pub install_hint: String,
}

#[tauri::command]
pub async fn lsp_status(path: String) -> Result<LspStatus, String> {
    let spec = spec_for_path(Path::new(&path)).ok_or_else(|| {
        err(format!(
            "LSP: bu dosya türü için tanımlı sunucu yok: {path}"
        ))
    })?;
    Ok(LspStatus {
        available: command_on_path(spec.0.command),
        server: spec.0.id.to_string(),
        command: spec.0.command.to_string(),
        language: spec.1.to_string(),
        install_hint: spec.0.install_hint.to_string(),
    })
}

#[derive(Debug, Serialize)]
pub struct LspDiagnosticsOut {
    pub path: String,
    pub server: String,
    pub language: String,
    pub diagnostics: Vec<LspDiagnostic>,
    /// Sunucu bekleme süresi içinde yeni tanılama yayınlamadı.
    pub pending: bool,
}

#[tauri::command]
pub async fn lsp_diagnostics(
    state: State<'_, LspState>,
    root: String,
    path: String,
    wait_ms: Option<u64>,
) -> Result<LspDiagnosticsOut, String> {
    let (base, full, spec, rel) = prepare(&root, &path)?;
    let client = state.client_for(&base, spec).await?;
    let doc = client.ensure_open(&base, &full).await?;
    let wait = Duration::from_millis(
        wait_ms
            .unwrap_or(DEFAULT_DIAG_WAIT_MS)
            .min(MAX_DIAG_WAIT_MS),
    );
    let mut pending = false;
    if doc.changed {
        pending = !client
            .wait_diagnostics(&doc.uri, doc.seq_before, wait)
            .await;
    } else if client.diag_seq(&doc.uri).await == 0 {
        // İlk tanılama henüz gelmediyse kısa bir pencere bekle.
        pending = !client
            .wait_diagnostics(&doc.uri, 0, wait.min(Duration::from_millis(1_000)))
            .await;
    }

    let items = client
        .shared
        .diagnostics
        .lock()
        .await
        .get(&doc.uri)
        .map(|d| d.items.clone())
        .unwrap_or_else(|| Value::Array(vec![]));
    let lines = split_lines(&doc.content);
    let mut diagnostics = Vec::new();
    if let Some(list) = items.as_array() {
        for item in list {
            let Some(range) = item.get("range") else {
                continue;
            };
            let Some((diag_path, line, column, end_line, end_column)) =
                range_to_out(&base, &doc.uri, &lines, range)
            else {
                continue;
            };
            let code = item.get("code").map(|c| match c {
                Value::String(s) => s.clone(),
                other => other.to_string(),
            });
            diagnostics.push(LspDiagnostic {
                path: diag_path,
                line,
                column,
                end_line,
                end_column,
                severity: severity_name(item.get("severity").and_then(Value::as_u64)).to_string(),
                message: item
                    .get("message")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string(),
                source: item
                    .get("source")
                    .and_then(Value::as_str)
                    .map(str::to_string),
                code,
            });
        }
    }
    Ok(LspDiagnosticsOut {
        path: rel,
        server: spec.id.to_string(),
        language: language_id(full.extension().and_then(|e| e.to_str()).unwrap_or("")).to_string(),
        diagnostics,
        pending,
    })
}

#[tauri::command]
pub async fn lsp_definition(
    state: State<'_, LspState>,
    root: String,
    path: String,
    line: Option<u64>,
    column: Option<u64>,
) -> Result<Vec<LspLocation>, String> {
    let (base, full, spec, _) = prepare(&root, &path)?;
    let client = state.client_for(&base, spec).await?;
    let doc = client.ensure_open(&base, &full).await?;
    let lines = split_lines(&doc.content);
    let position = position_from_line_col(
        &lines,
        parse_u64_arg(line, 1).max(1),
        parse_u64_arg(column, 1).max(1),
    );
    let result = client
        .request(
            "textDocument/definition",
            json!({ "textDocument": { "uri": doc.uri }, "position": position }),
            REQUEST_TIMEOUT,
        )
        .await?;
    Ok(normalize_locations(&base, &lines, &result))
}

#[tauri::command]
pub async fn lsp_references(
    state: State<'_, LspState>,
    root: String,
    path: String,
    line: Option<u64>,
    column: Option<u64>,
    include_declaration: Option<bool>,
) -> Result<Vec<LspLocation>, String> {
    let (base, full, spec, _) = prepare(&root, &path)?;
    let client = state.client_for(&base, spec).await?;
    let doc = client.ensure_open(&base, &full).await?;
    let lines = split_lines(&doc.content);
    let position = position_from_line_col(
        &lines,
        parse_u64_arg(line, 1).max(1),
        parse_u64_arg(column, 1).max(1),
    );
    let result = client
        .request(
            "textDocument/references",
            json!({
                "textDocument": { "uri": doc.uri },
                "position": position,
                "context": { "includeDeclaration": include_declaration.unwrap_or(true) },
            }),
            REQUEST_TIMEOUT,
        )
        .await?;
    Ok(normalize_locations(&base, &lines, &result))
}

#[derive(Debug, Serialize)]
pub struct LspHoverOut {
    pub text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub location: Option<LspLocation>,
}

#[tauri::command]
pub async fn lsp_hover(
    state: State<'_, LspState>,
    root: String,
    path: String,
    line: Option<u64>,
    column: Option<u64>,
) -> Result<LspHoverOut, String> {
    let (base, full, spec, _) = prepare(&root, &path)?;
    let client = state.client_for(&base, spec).await?;
    let doc = client.ensure_open(&base, &full).await?;
    let lines = split_lines(&doc.content);
    let position = position_from_line_col(
        &lines,
        parse_u64_arg(line, 1).max(1),
        parse_u64_arg(column, 1).max(1),
    );
    let result = client
        .request(
            "textDocument/hover",
            json!({ "textDocument": { "uri": doc.uri }, "position": position }),
            REQUEST_TIMEOUT,
        )
        .await?;
    let text = result.get("contents").map(hover_text).unwrap_or_default();
    let location = result.get("range").and_then(|range| {
        range_to_out(&base, &doc.uri, &lines, range).map(
            |(path, line, column, end_line, end_column)| LspLocation {
                path,
                line,
                column,
                end_line,
                end_column,
            },
        )
    });
    Ok(LspHoverOut { text, location })
}

#[tauri::command]
pub async fn lsp_stop(state: State<'_, LspState>, root: String) -> Result<(), String> {
    let base = canonical_root(&root)?;
    state.remove_root(&base);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn uzantiya_gore_sunucu_secer() {
        assert_eq!(spec_for_ext("ts").unwrap().id, "typescript");
        assert_eq!(spec_for_ext("TSX").unwrap().id, "typescript");
        assert_eq!(spec_for_ext("rs").unwrap().id, "rust");
        assert_eq!(spec_for_ext("py").unwrap().id, "python");
        assert!(spec_for_ext("txt").is_none());
    }

    #[test]
    fn language_id_uzantilari() {
        assert_eq!(language_id("tsx"), "typescriptreact");
        assert_eq!(language_id("mjs"), "javascript");
        assert_eq!(language_id("hpp"), "cpp");
        assert_eq!(language_id("yml"), "yaml");
    }

    #[test]
    fn utf16_konum_donusumu_emoji_ile() {
        // "a😀b": 😀 iki UTF-16 code unit.
        let line = "a😀b";
        assert_eq!(char_to_utf16(line, 1), 0);
        assert_eq!(char_to_utf16(line, 2), 1); // 😀 öncesi
        assert_eq!(char_to_utf16(line, 3), 3); // 😀 sonrası
        assert_eq!(char_to_utf16(line, 4), 4);
        assert_eq!(utf16_to_char(line, 0), 0);
        assert_eq!(utf16_to_char(line, 1), 1);
        assert_eq!(utf16_to_char(line, 3), 2);
        assert_eq!(utf16_to_char(line, 4), 3);
    }

    #[test]
    fn hover_metni_bicimleri() {
        assert_eq!(hover_text(&json!("tek")), "tek");
        assert_eq!(
            hover_text(&json!({ "kind": "markdown", "value": "**x**" })),
            "**x**"
        );
        assert_eq!(hover_text(&json!(["bir", { "value": "iki" }])), "bir\niki");
    }

    #[tokio::test]
    async fn framed_mesaj_okunur() {
        let body = r#"{"jsonrpc":"2.0","id":1,"result":null}"#;
        let raw = format!(
            "Content-Length: {}\r\nContent-Type: application/vscode-jsonrpc; charset=utf-8\r\n\r\n{}",
            body.len(),
            body
        );
        let mut reader = BufReader::new(raw.as_bytes());
        let msg = read_message(&mut reader).await.unwrap().unwrap();
        assert_eq!(msg["id"], 1);
        assert!(msg["result"].is_null());
    }

    #[tokio::test]
    async fn eksik_content_length_reddedilir() {
        let mut reader = BufReader::new(b"Content-Type: x\r\n\r\n{}".as_slice());
        assert!(read_message(&mut reader).await.is_err());
    }

    #[tokio::test]
    async fn bilinmeyen_dosya_turu_reddedilir() {
        let tmp = std::env::temp_dir();
        let path = tmp.join("macrocode-lsp-test.txt");
        std::fs::write(&path, "x").unwrap();
        let root = tmp.to_string_lossy().to_string();
        let r = prepare(&root, path.file_name().unwrap().to_str().unwrap());
        // .txt için sunucu yok.
        assert!(r.is_err());
        let _ = std::fs::remove_file(&path);
    }

    /// Yerel doğrulama: gerçek bir dil sunucusu (`clangd`) ile initialize →
    /// didOpen → publishDiagnostics → didChange → definition. Sunucu kurulu
    /// değilse ya da kullanılamıyorsa sessizce geçer.
    #[tokio::test]
    #[ignore = "clangd gerekir; yerel uçtan uca doğrulama"]
    async fn clangd_uctan_uca() {
        if !command_on_path("clangd") {
            return;
        }
        let root = std::env::temp_dir().join(format!(
            "macrocode-lsp-e2e-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&root).unwrap();
        let file = root.join("main.c");
        std::fs::write(
            &file,
            "int add(int a, int b) { return a + b; }\n\nint main(void) {\n    int x = missing_symbol;\n    return add(x, 1);\n}\n",
        )
        .unwrap();
        let canon = canonical_root(root.to_str().unwrap()).unwrap();
        let spec = spec_for_ext("c").unwrap();
        let Ok(client) = spawn_client(&canon, spec).await else {
            let _ = std::fs::remove_dir_all(&root);
            return;
        };
        let doc = client.ensure_open(&canon, &file).await.unwrap();
        assert!(doc.changed);
        assert!(
            client
                .wait_diagnostics(&doc.uri, doc.seq_before, Duration::from_secs(20))
                .await,
            "tanılama yayınlanmadı"
        );
        let diags = client
            .shared
            .diagnostics
            .lock()
            .await
            .get(&doc.uri)
            .map(|d| d.items.clone())
            .unwrap_or_default();
        let text = diags.to_string();
        assert!(
            text.contains("missing_symbol"),
            "beklenen tanılama yok: {text}"
        );

        // DidChange: hatayı düzelt ve tanımlamaya git.
        std::fs::write(
            &file,
            "int add(int a, int b) { return a + b; }\n\nint main(void) {\n    int x = 3;\n    return add(x, 1);\n}\n",
        )
        .unwrap();
        let doc2 = client.ensure_open(&canon, &file).await.unwrap();
        assert!(doc2.changed, "değişiklik sunucuya bildirilmedi");
        let lines = split_lines(&doc2.content);
        let target = position_from_line_col(&lines, 5, 12); // `add`
        let def = client
            .request(
                "textDocument/definition",
                json!({ "textDocument": { "uri": doc2.uri }, "position": target }),
                Duration::from_secs(15),
            )
            .await
            .expect("definition yanıtı alınamadı");
        let locations = normalize_locations(&canon, &lines, &def);
        assert!(
            locations.iter().any(|l| l.path == "main.c" && l.line == 1),
            "definition bulunamadı: {locations:?}"
        );
        client.kill().await;
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn location_link_ve_location_normalize_edilir() {
        let value = json!([
            { "uri": "file:///tmp/root/a.rs", "range": { "start": { "line": 0, "character": 0 }, "end": { "line": 0, "character": 2 } } },
            { "targetUri": "file:///tmp/root/b.rs", "targetSelectionRange": { "start": { "line": 1, "character": 1 }, "end": { "line": 1, "character": 3 } } }
        ]);
        let lines = vec!["aa", "bbb"];
        let out = normalize_locations(Path::new("/tmp/root"), &lines, &value);
        assert_eq!(out.len(), 2);
        assert_eq!(out[0].path, "a.rs");
        assert_eq!(out[0].line, 1);
        assert_eq!(out[1].path, "b.rs");
        assert_eq!(out[1].line, 2);
        assert_eq!(out[1].column, 2);
    }

    /// Sürücüsüz mutlak URI yol **köklü** kalmalı; aksi hâlde göreli yol
    /// oluşur ve `rel_path` kök düşürüldüğü için konumu atar (Windows
    /// `to_file_path()` sürücü harfi taşımayan yollarda hata döner).
    #[test]
    #[cfg(windows)]
    fn uri_to_path_surucu_ve_surucusuz_yollari_cozer() {
        let drive = Url::parse("file:///C:/root/a.rs").unwrap();
        assert_eq!(uri_to_path(&drive).unwrap(), PathBuf::from("C:/root/a.rs"));
        let drive_less = Url::parse("file:///tmp/root/a.rs").unwrap();
        assert_eq!(
            uri_to_path(&drive_less).unwrap(),
            PathBuf::from("/tmp/root/a.rs")
        );
    }
}
