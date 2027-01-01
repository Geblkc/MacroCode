use futures_util::StreamExt;
use serde::Serialize;
use std::collections::HashMap;
use std::sync::OnceLock;
use std::time::Duration;
use tauri::ipc::Channel;

use super::net_error::error_chain;

/// Bağlantı hızlı başarısız olmalı (erişilemez host 10 sn'de düşer).
const CONNECT_TIMEOUT_SECS: u64 = 10;
/// Header/chunkarası okuma üst sınırı — `proxy.rs` ile aynı değer. Toplam
/// istek timeout'u KONMAZ; SSE uzun sürebilir.
const READ_TIMEOUT_SECS: u64 = 300;

/// Faz 4: istemciyi her istekte yeniden kurmak TLS el sıkışması ve bağlantı
/// havuzunu çöpe atıyordu. Süreç boyunca tek istemci paylaşılır. Redirect
/// hâlâ tamamen kapalı (x-api-key'in cross-host'a taşınmaması için).
static CLIENT: OnceLock<Result<reqwest::Client, String>> = OnceLock::new();

fn anthropic_client() -> Result<&'static reqwest::Client, String> {
    CLIENT
        .get_or_init(|| {
            reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                // Takılı bir soket akışı sonsuza kadar beklemesin. Toplam
                // istek timeout'u KONMAZ — SSE akışı uzun sürebilir.
                .connect_timeout(Duration::from_secs(CONNECT_TIMEOUT_SECS))
                .read_timeout(Duration::from_secs(READ_TIMEOUT_SECS))
                // Küçük SSE paketlerinin Nagle gecikmesine takılmasını engelle.
                .tcp_nodelay(true)
                .build()
                .map_err(|e| format!("istemci kurulamadı: {e}"))
        })
        .as_ref()
        .map_err(|e| e.clone())
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageEvent {
    pub input: u32,
    pub output: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cache_read: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cache_write: Option<u32>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ToolUseEvent {
    pub id: String,
    pub name: String,
    pub input: serde_json::Value,
}

#[derive(Debug, Clone, Serialize)]
pub struct ThinkingEvent {
    pub thinking: String,
    pub signature: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct StreamEvent {
    pub text: String,
    pub done: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub usage: Option<UsageEvent>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reasoning: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tool_calls: Option<Vec<ToolUseEvent>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thinking: Option<Vec<ThinkingEvent>>,
}

fn text_ev(text: String) -> StreamEvent {
    StreamEvent {
        text,
        done: false,
        error: None,
        usage: None,
        reasoning: None,
        tool_calls: None,
        thinking: None,
    }
}

fn usage_ev(input: u32, output: u32, cache_read: u32, cache_write: u32) -> StreamEvent {
    StreamEvent {
        text: String::new(),
        done: false,
        error: None,
        usage: Some(UsageEvent {
            input,
            output,
            cache_read: (cache_read > 0).then_some(cache_read),
            cache_write: (cache_write > 0).then_some(cache_write),
        }),
        reasoning: None,
        tool_calls: None,
        thinking: None,
    }
}

fn reasoning_ev(reasoning: String) -> StreamEvent {
    StreamEvent {
        text: String::new(),
        done: false,
        error: None,
        usage: None,
        reasoning: Some(reasoning),
        tool_calls: None,
        thinking: None,
    }
}

fn done_ev() -> StreamEvent {
    StreamEvent {
        text: String::new(),
        done: true,
        error: None,
        usage: None,
        reasoning: None,
        tool_calls: None,
        thinking: None,
    }
}

/// Faz 7 (P0-B) — metin delta'ları için birleştirme penceresi (ms).
/// SSE her token'da bir olay üretir; her olay için Tauri kanalından JSON
/// serialize + JS callback + store yazımı gitmesin diye metin bu pencerede
/// biriktirilir. TS tarafındaki `deltaBatch` (16 ms) ile aynı büyüklük;
/// iki katman üst üste binince toplam gecikme ~32 ms'de kalır.
const TEXT_BATCH_MS: u64 = 16;
/// Birleştirme bayt eşiği: pencere dolmadan da bu boyutta yazılır.
const TEXT_BATCH_MAX_BYTES: usize = 2048;

/// Faz 10 — `StreamAcc` birikim tavanı (alan başına bayt). Model patolojik
/// büyüklükte `tool_use` JSON'u veya thinking üretirse Rust tarafında sınırsız
/// bellek büyümesini engeller; tavana ulaşan parça yok sayılır.
const STREAM_ACC_MAX_BYTES: usize = 4 * 1024 * 1024;

/// `dst`'ye en fazla `max_bytes` bayt olacak şekilde (UTF-8 sınırında) ekler.
fn push_capped(dst: &mut String, part: &str, max_bytes: usize) {
    if part.is_empty() || dst.len() >= max_bytes {
        return;
    }
    let remaining = max_bytes - dst.len();
    if part.len() <= remaining {
        dst.push_str(part);
        return;
    }
    let mut end = remaining;
    while end > 0 && !part.is_char_boundary(end) {
        end -= 1;
    }
    if end > 0 {
        dst.push_str(&part[..end]);
    }
}

/// Metin olayı mı? (yalnız `text` dolu; reasoning/usage/thinking/tool yok)
fn is_text_event(ev: &StreamEvent) -> bool {
    !ev.text.is_empty()
        && !ev.done
        && ev.error.is_none()
        && ev.usage.is_none()
        && ev.reasoning.is_none()
        && ev.tool_calls.is_none()
        && ev.thinking.is_none()
}

/// Faz 7 (P0-B) — metin delta'larını pencerede birleştirir.
///
/// Sıra korunur: birleştirme **yalnız** ardışık metin olaylarını kapsar.
/// Sıra değiştiren her olay (reasoning/usage/tool/thinking/done) gelmeden
/// önce `take()` ile beklemedeki metin yazılır → kanal sırası akış sırasıyla
/// birebir aynı kalır.
#[derive(Debug, Default)]
struct TextBatcher {
    pending: String,
    since: Option<std::time::Instant>,
}

impl TextBatcher {
    fn push(&mut self, text: &str) {
        if text.is_empty() {
            return;
        }
        if self.since.is_none() {
            self.since = Some(std::time::Instant::now());
        }
        self.pending.push_str(text);
    }

    /// Pencere/bayt eşiği doldu mu? (boşken false)
    fn ready(&self) -> bool {
        match self.since {
            None => false,
            Some(t) => {
                self.pending.len() >= TEXT_BATCH_MAX_BYTES
                    || t.elapsed() >= Duration::from_millis(TEXT_BATCH_MS)
            }
        }
    }

    /// Bekleyeni alır (yazılacak metin). Boşsa `None`.
    fn take(&mut self) -> Option<String> {
        if self.pending.is_empty() {
            self.since = None;
            return None;
        }
        self.since = None;
        Some(std::mem::take(&mut self.pending))
    }

    /// Bekleyen metin için son yazma anı (timeout planlaması için).
    fn deadline(&self) -> Option<tokio::time::Instant> {
        self.since
            .map(|t| tokio::time::Instant::from_std(t) + Duration::from_millis(TEXT_BATCH_MS))
    }
}

/// Faz 4 — tur içi birikim: tool_use blokları + imzalı thinking blokları.
/// Metin/reasoning anlık event'lerle akar; bunlar turun final listesidir.
#[derive(Debug, Default)]
struct StreamAcc {
    tool_ids: HashMap<usize, (String, String)>,
    tool_json: HashMap<usize, String>,
    thinking_text: HashMap<usize, String>,
    thinking_sig: HashMap<usize, String>,
}

impl StreamAcc {
    fn feed(&mut self, json: &serde_json::Value) {
        let kind = json.get("type").and_then(|v| v.as_str()).unwrap_or("");
        let index = json.get("index").and_then(|v| v.as_u64()).unwrap_or(0) as usize;
        if kind == "content_block_start" {
            let block_type = json
                .get("content_block")
                .and_then(|b| b.get("type"))
                .and_then(|v| v.as_str())
                .unwrap_or("");
            if block_type == "tool_use" {
                let id = json
                    .get("content_block")
                    .and_then(|b| b.get("id"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                let name = json
                    .get("content_block")
                    .and_then(|b| b.get("name"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                self.tool_ids.insert(index, (id, name));
                self.tool_json.entry(index).or_default();
            }
            return;
        }
        if kind != "content_block_delta" {
            return;
        }
        let delta = match json.get("delta") {
            Some(d) => d,
            None => return,
        };
        let delta_type = delta.get("type").and_then(|v| v.as_str()).unwrap_or("");
        match delta_type {
            "input_json_delta" => {
                if let Some(part) = delta.get("partial_json").and_then(|v| v.as_str()) {
                    push_capped(
                        self.tool_json.entry(index).or_default(),
                        part,
                        STREAM_ACC_MAX_BYTES,
                    );
                }
            }
            "thinking_delta" => {
                if let Some(t) = delta.get("thinking").and_then(|v| v.as_str()) {
                    push_capped(
                        self.thinking_text.entry(index).or_default(),
                        t,
                        STREAM_ACC_MAX_BYTES,
                    );
                }
            }
            "signature_delta" => {
                if let Some(s) = delta.get("signature").and_then(|v| v.as_str()) {
                    push_capped(
                        self.thinking_sig.entry(index).or_default(),
                        s,
                        STREAM_ACC_MAX_BYTES,
                    );
                }
            }
            _ => {}
        }
    }

    fn tool_calls(&self) -> Vec<ToolUseEvent> {
        let mut idx: Vec<usize> = self.tool_ids.keys().copied().collect();
        idx.sort_unstable();
        idx.into_iter()
            .filter_map(|i| {
                let (id, name) = self.tool_ids.get(&i)?;
                if name.is_empty() {
                    return None;
                }
                let raw = self.tool_json.get(&i).map(String::as_str).unwrap_or("");
                let input = if raw.trim().is_empty() {
                    serde_json::Value::Object(serde_json::Map::new())
                } else {
                    serde_json::from_str(raw)
                        .unwrap_or(serde_json::Value::Object(serde_json::Map::new()))
                };
                Some(ToolUseEvent {
                    id: if id.is_empty() {
                        format!("call-{i}")
                    } else {
                        id.clone()
                    },
                    name: name.clone(),
                    input,
                })
            })
            .collect()
    }

    fn thinking(&self) -> Vec<ThinkingEvent> {
        let mut idx: Vec<usize> = self.thinking_text.keys().copied().collect();
        idx.sort_unstable();
        idx.into_iter()
            .map(|i| ThinkingEvent {
                thinking: self.thinking_text.get(&i).cloned().unwrap_or_default(),
                signature: self.thinking_sig.get(&i).cloned().unwrap_or_default(),
            })
            .collect()
    }
}

/// O7 — istek gövdesinin kurulumu (saf fonksiyon, test edilebilir).
/// `system` değer bütünlüğü korunur: TS tarafı eşik kararı verir ve düz
/// string YA DA `[{type:'text', text, cache_control:{type:'ephemeral'}}]`
/// dizisi gönderir; Rust passthrough olur. Boş string/Null → alan hiç
/// konmaz (API 400 koruması ile işaretlenmiş boş blok göndermemek için).
#[allow(clippy::too_many_arguments)]
fn build_request_body(
    model: &str,
    max_tokens: Option<u32>,
    system: Option<serde_json::Value>,
    messages: Vec<serde_json::Value>,
    tools: Option<serde_json::Value>,
    thinking: Option<serde_json::Value>,
    output_config: Option<serde_json::Value>,
    temperature: Option<f64>,
    top_p: Option<f64>,
) -> serde_json::Value {
    let mut body = serde_json::json!({
        "model": model,
        "max_tokens": max_tokens.unwrap_or(4096),
        "stream": true,
        "messages": messages,
    });
    if let Some(sp) = system {
        let empty_text = sp.as_str().is_some_and(|s| s.trim().is_empty());
        if !sp.is_null() && !empty_text {
            body["system"] = sp;
        }
    }
    if let Some(t) = tools {
        if !t.is_null() {
            body["tools"] = t;
        }
    }
    if let Some(th) = thinking {
        if !th.is_null() {
            body["thinking"] = th;
        }
    }
    if let Some(oc) = output_config {
        if !oc.is_null() {
            body["output_config"] = oc;
        }
    }
    if let Some(temp) = temperature {
        body["temperature"] = serde_json::json!(temp);
    }
    if let Some(tp) = top_p {
        body["top_p"] = serde_json::json!(tp);
    }
    body
}

/// Varsayılan Anthropic Messages uç noktası (`base_url` verilmediğinde).
const DEFAULT_ANTHROPIC_MESSAGES_URL: &str = "https://api.anthropic.com/v1/messages";

/// `base_url` → tam Messages URL'i çözümlemesi (saf fonksiyon, test dostu).
///
/// Kurallar:
/// - `None` (veya boş değil ama belirtilmemişse) → varsayılan uç nokta,
/// - sondaki `/` temizlenir,
/// - `/v1/messages` ile biten yol aynen korunur,
/// - `/v1` ile biten yola `/messages` eklenir,
/// - diğer yolların sonuna `/v1/messages` eklenir (`https://proxy` → `…/v1/messages`),
/// - yalnızca `http`/`https` şemaları kabul edilir,
/// - kimlik bilgisi (`user:pass@`) ve query/fragment reddedilir.
fn resolve_messages_url(base_url: Option<&str>) -> Result<String, String> {
    let Some(raw) = base_url else {
        return Ok(DEFAULT_ANTHROPIC_MESSAGES_URL.to_string());
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("base_url geçersiz: boş adres · http(s)://host gerekli".to_string());
    }
    // URL parse etmeden önce ham metinde reddet: parse bazı biçimleri normalize
    // edip sessizce yutabilir (ör. `#frag` veya `?a=1`).
    if trimmed.contains('?') {
        return Err("base_url geçersiz: query string içeremez".to_string());
    }
    if trimmed.contains('#') {
        return Err("base_url geçersiz: fragment içeremez".to_string());
    }
    let url = reqwest::Url::parse(trimmed).map_err(|e| format!("base_url geçersiz: {e}"))?;
    match url.scheme() {
        "http" | "https" => {}
        other => {
            return Err(format!(
                "base_url geçersiz: desteklenmeyen şema `{other}` · yalnızca http/https"
            ))
        }
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("base_url geçersiz: kimlik bilgisi (user:pass@) içeremez".to_string());
    }
    if url.host_str().map(str::is_empty).unwrap_or(true) {
        return Err("base_url geçersiz: host eksik".to_string());
    }
    let path = url.path().trim_end_matches('/');
    let path = if path.ends_with("/v1/messages") {
        path.to_string()
    } else if path.ends_with("/v1") {
        format!("{path}/messages")
    } else {
        format!("{path}/v1/messages")
    };
    let mut out = url;
    out.set_path(&path);
    out.set_query(None);
    out.set_fragment(None);
    Ok(out.to_string())
}

/// İlk bağlantıyı kurar. Hata mesajı `ag hatasi:` ile başlar — frontend bunu
/// `NetworkStreamError(phase: before-response)` olarak sınıflandırır.
///
/// `base_url` verilirse istek oraya (`resolve_messages_url` kurallarıyla)
/// gider; `None` → `https://api.anthropic.com/v1/messages`.
async fn send_anthropic(
    client: &reqwest::Client,
    api_key: &str,
    body: &serde_json::Value,
    base_url: Option<&str>,
) -> Result<reqwest::Response, String> {
    let url = resolve_messages_url(base_url)?;
    client
        .post(url)
        .header("content-type", "application/json")
        .header("x-api-key", api_key)
        .header("anthropic-version", "2023-06-01")
        .json(body)
        .send()
        .await
        .map_err(|e| format!("ag hatasi: {}", error_chain(&e)))
}

/// Anthropic SSE proxy: WebView CORS'una takilmamak icin istek Rust'tan cikar,
/// token'lar Tauri IPC Channel uzerinden istemciye akar.
/// Faz 4 (K7): tool-use + vision + thinking destekler; istek gövdesi frontend'de
/// (`buildAnthropicMessages`) kurulur, Rust saf proxy'dir.
///
/// O7 cache düzeltmesi: `system` artık `serde_json::Value` (string YA DA
/// cache_control'lu blok dizisi). Eşik kararı TS'te (`promptCache.ts`
/// `cacheableBySize`) verilir ve fetch/Rust İKİ yolu da aynı gövdeyi kurar —
/// eskiden Rust yolu system önekini asla işaretlemiyordu (cacheWrite hep 0).
///
/// Hata sozlesmesi: HTTP hata -> `Err("http {status}: {snippet}")`
/// (frontend status'u parse edip ProviderError'a cevirir).
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn stream_anthropic(
    api_key: String,
    model: String,
    system: Option<serde_json::Value>,
    messages: Vec<serde_json::Value>,
    tools: Option<serde_json::Value>,
    thinking: Option<serde_json::Value>,
    output_config: Option<serde_json::Value>,
    temperature: Option<f64>,
    top_p: Option<f64>,
    max_tokens: Option<u32>,
    on_chunk: Channel<StreamEvent>,
    // Opsiyonel özel taban adres (ör. `https://proxy/v1`). `None` → resmî
    // Anthropic uç noktası. Çözümleme `resolve_messages_url` ile yapılır;
    // geçersiz adres istek atılmadan `Err(...)` döner. (Parametre listesinde
    // doc yorumu Rust'ta yasak olduğu için düz yorum kullanılır.)
    base_url: Option<String>,
) -> Result<(), String> {
    if api_key.trim().is_empty() {
        return Err("http 401: api anahtarı eksik".to_string());
    }
    // Geçersiz base_url'yi istek/retry öncesi net biçimde reddet.
    resolve_messages_url(base_url.as_deref())?;
    let body = build_request_body(
        &model,
        max_tokens,
        system,
        messages,
        tools,
        thinking,
        output_config,
        temperature,
        top_p,
    );

    // L2: yönlendirme TAMAMEN kapalı — reqwest varsayılan politikası (10 hops)
    // `Authorization`'ı cross-host'ta düşürür ama `x-api-key` DÜŞÜRMEZ; API
    // zaten redirect kullanmadığından 3xx yanıtı `http 3xx` hatası olarak döner.
    let client = anthropic_client()?;
    // Havuzda kalmış bayat bir bağlantı tek seferlik "connection reset"
    // üretebiliyordu. Hiçbir byte okunmadığı için ilk `.send()` hatasında
    // bir kez yeniden denemek güvenlidir (usage/token kaydı oluşmaz).
    let base = base_url.as_deref();
    let res = match send_anthropic(client, &api_key, &body, base).await {
        Ok(res) => res,
        Err(first) => {
            tokio::time::sleep(Duration::from_millis(250)).await;
            send_anthropic(client, &api_key, &body, base)
                .await
                .map_err(|second| format!("{first} (tekrar denemesi: {second})"))?
        }
    };

    let status = res.status();
    if !status.is_success() {
        let text = res.text().await.unwrap_or_default();
        let snippet: String = text.chars().take(300).collect();
        let msg = if snippet.is_empty() {
            format!("http {}", status.as_u16())
        } else {
            format!("http {}: {}", status.as_u16(), snippet)
        };
        return Err(msg);
    }

    let mut acc = StreamAcc::default();
    let mut stream = res.bytes_stream();
    // Ham bayt tamponu: UTF-8 karakteri ağ parçası sınırında bölünebilir;
    // satır tamamlanmadan metne çevirmek çok baytlı karakterleri bozar.
    let mut buf: Vec<u8> = Vec::new();
    // Faz 7 (P0-B): metin delta'ları 40 ms / ≥2 KB pencerede birleştirilir.
    let mut batcher = TextBatcher::default();

    macro_rules! flush_text {
        () => {
            if let Some(text) = batcher.take() {
                if on_chunk.send(text_ev(text)).is_err() {
                    return Ok(());
                }
            }
        };
    }

    macro_rules! pump {
        ($line:expr, $acc:expr) => {{
            for ev in handle_sse_line($line, $acc)? {
                // Ardışık metin olayları biriktirilir; sıra değiştiren her olay
                // (reasoning/usage/tool/thinking/done) öncesinde beklemedeki
                // metin yazılır → kanal sırası akış sırasıyla aynı kalır.
                if is_text_event(&ev) {
                    batcher.push(&ev.text);
                    if batcher.ready() {
                        flush_text!();
                    }
                    continue;
                }
                flush_text!();
                // Kanal kapandıysa istemci abort etmiş/gitmiş demektir:
                // akışı sessizce bitir, boşa indirme yapma.
                if on_chunk.send(ev).is_err() {
                    return Ok(());
                }
            }
        }};
    }

    loop {
        // Bekleyen metin varsa pencerenin dolmasını bir zamanlayıcıyla bekle;
        // yoksa hiç tetiklenmeyen bir future ile yalnız akışı bekle.
        let deadline = batcher.deadline();
        tokio::select! {
            item = stream.next() => {
                match item {
                    // Akış başladıktan sonra kopan bağlantı: frontend
                    // `mid-stream` olarak etiketler ve kısmi çıktıyı geri alıp
                    // turu yeniden dener.
                    Some(item) => {
                        let bytes = item.map_err(|e| format!("akış hatası: {}", error_chain(&e)))?;
                        buf.extend_from_slice(&bytes);
                        for line in drain_sse_lines(&mut buf) {
                            pump!(&line, &mut acc);
                        }
                    }
                    None => break,
                }
            }
            _ = async {
                match deadline {
                    Some(d) => tokio::time::sleep_until(d).await,
                    None => std::future::pending::<()>().await,
                }
            } => {
                flush_text!();
            }
        }
    }
    if !buf.is_empty() {
        let rest = String::from_utf8_lossy(&buf);
        if !rest.trim().is_empty() {
            for line in rest.split('\n') {
                pump!(line, &mut acc);
            }
        }
    }
    // Akış bitti: birikmiş metin final listelerden ÖNCE yazılır (sıra korunur).
    flush_text!();

    // Final birikmiş listeler (thinking önce: Anthropic sıra kuralı).
    let thinking = acc.thinking();
    if !thinking.is_empty()
        && on_chunk
            .send(StreamEvent {
                text: String::new(),
                done: false,
                error: None,
                usage: None,
                reasoning: None,
                tool_calls: None,
                thinking: Some(thinking),
            })
            .is_err()
    {
        return Ok(());
    }
    let calls = acc.tool_calls();
    if !calls.is_empty()
        && on_chunk
            .send(StreamEvent {
                text: String::new(),
                done: false,
                error: None,
                usage: None,
                reasoning: None,
                tool_calls: Some(calls),
                thinking: None,
            })
            .is_err()
    {
        return Ok(());
    }

    let _ = on_chunk.send(done_ev());
    Ok(())
}

/// Tampondaki tamamlanmış (`\n` ile biten) satırları ham baytlardan çıkarır.
/// Satır tamamlanmadan UTF-8 çözümü yapılmaz; ağ parçası sınırı çok baytlı
/// bir karakteri bölse bile satır bütünlüğü korunur.
fn drain_sse_lines(buf: &mut Vec<u8>) -> Vec<String> {
    let mut lines = Vec::new();
    while let Some(nl) = buf.iter().position(|b| *b == b'\n') {
        let raw: Vec<u8> = buf.drain(..=nl).collect();
        lines.push(String::from_utf8_lossy(&raw).into_owned());
    }
    lines
}

/// Tek SSE satirindan cikan olaylar (text/reasoning ve/veya usage).
/// Bos vec = atlanan satir; hata event'i `Err` doner.
/// Başarıyla parse edilen her payload ayrıca `acc` birikimine beslenir
/// (tool_use + thinking final listeleri için).
fn handle_sse_line(line: &str, acc: &mut StreamAcc) -> Result<Vec<StreamEvent>, String> {
    let t = line.trim();
    if t.is_empty() || t.starts_with(':') || t.starts_with("event:") {
        return Ok(vec![]);
    }
    let payload = if let Some(rest) = t.strip_prefix("data:") {
        rest.trim_start()
    } else {
        return Ok(vec![]);
    };
    if payload == "[DONE]" {
        return Ok(vec![]);
    }
    // Bozuk satır tüm akışı öldürmez: atla (fetch yolundaki parseJsonPayload ile aynı).
    let Ok(json) = serde_json::from_str::<serde_json::Value>(payload) else {
        return Ok(vec![]);
    };
    if json.get("type").and_then(|v| v.as_str()) == Some("error") {
        let msg = json
            .get("error")
            .and_then(|e| e.get("message"))
            .and_then(|m| m.as_str())
            .unwrap_or("anthropic hata");
        return Err(msg.to_string());
    }
    acc.feed(&json);
    let mut out = Vec::new();
    let kind = json.get("type").and_then(|v| v.as_str()).unwrap_or("");
    // message_start usage (input + prompt cache) / message_delta usage (output,
    // kumulatif). Anthropic `input_tokens` cache'li kısmı içermez; toplam input
    // = input + cache_read + cache_creation (TS fetch yoluyla aynı normalizasyon).
    if let Some(u) = json.get("message").and_then(|m| m.get("usage")) {
        let base = u.get("input_tokens").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
        let cache_read = u
            .get("cache_read_input_tokens")
            .and_then(|v| v.as_u64())
            .unwrap_or(0) as u32;
        let cache_write = u
            .get("cache_creation_input_tokens")
            .and_then(|v| v.as_u64())
            .unwrap_or(0) as u32;
        let input = base.saturating_add(cache_read).saturating_add(cache_write);
        let output = u.get("output_tokens").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
        if input > 0 || output > 0 || cache_read > 0 || cache_write > 0 {
            out.push(usage_ev(input, output, cache_read, cache_write));
        }
    }
    if kind == "message_delta" {
        if let Some(u) = json.get("usage") {
            let input = u.get("input_tokens").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
            let output = u.get("output_tokens").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
            if input > 0 || output > 0 {
                out.push(usage_ev(input, output, 0, 0));
            }
        }
    }
    let is_delta = kind == "content_block_delta";
    let delta_type = json
        .get("delta")
        .and_then(|d| d.get("type"))
        .and_then(|v| v.as_str())
        .unwrap_or("");
    if is_delta && delta_type == "text_delta" {
        if let Some(text) = json
            .get("delta")
            .and_then(|d| d.get("text"))
            .and_then(|v| v.as_str())
        {
            if !text.is_empty() {
                out.push(text_ev(text.to_string()));
            }
        }
    }
    // Faz 4: extended thinking anlık akışı (dim blok).
    if is_delta && delta_type == "thinking_delta" {
        if let Some(t) = json
            .get("delta")
            .and_then(|d| d.get("thinking"))
            .and_then(|v| v.as_str())
        {
            if !t.is_empty() {
                out.push(reasoning_ev(t.to_string()));
            }
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn acc_of(lines: &[&str]) -> StreamAcc {
        let mut acc = StreamAcc::default();
        for l in lines {
            let _ = handle_sse_line(l, &mut acc);
        }
        acc
    }

    fn body_with_system(sys: Option<serde_json::Value>) -> serde_json::Value {
        build_request_body(
            "claude-sonnet-5",
            Some(64),
            sys,
            vec![],
            None,
            None,
            None,
            None,
            None,
        )
    }

    /// O7 (Faz 11 paritesi) — `system` passthrough: fetch yolu ile Rust yolu
    /// AYNI gövdeyi kurmalı; eşik kararı TS'te, passthrough Rust'ta.
    #[test]
    fn o7_system_passthrough_cache_dizisi() {
        // 1) Düz string aynen gider.
        let b = body_with_system(Some(serde_json::json!("yönergeler")));
        assert_eq!(b["system"], serde_json::json!("yönergeler"));

        // 2) Asıl düzelme: cache_control'lu blok dizisi birebir geçer.
        let marked = serde_json::json!([
            {"type": "text", "text": "uzun sistem metni", "cache_control": {"type": "ephemeral"}}
        ]);
        let b2 = body_with_system(Some(marked.clone()));
        assert_eq!(b2["system"], marked);
        assert_eq!(
            b2["system"][0]["cache_control"]["type"],
            serde_json::json!("ephemeral")
        );
    }

    #[test]
    fn o7_system_bos_string_alan_konmaz() {
        // Boş string (beyaz boşluk dahil) → system alanı hiç konmaz.
        assert!(body_with_system(Some(serde_json::json!("")))
            .get("system")
            .is_none());
        assert!(body_with_system(Some(serde_json::json!("  ")))
            .get("system")
            .is_none());
        // None (invoke'tan taşınmadı) ve Null → alan yok.
        assert!(body_with_system(None).get("system").is_none());
        assert!(body_with_system(Some(serde_json::Value::Null))
            .get("system")
            .is_none());
        // Temel alanlar her durumda korunur.
        let b = body_with_system(Some(serde_json::json!("meta")));
        assert_eq!(b["model"], "claude-sonnet-5");
        assert_eq!(b["max_tokens"], 64);
        assert_eq!(b["stream"], true);
        assert!(b["messages"].as_array().unwrap().is_empty());
    }

    #[test]
    fn o7_diger_sog_vde_alanlari_korunur() {
        let tools = serde_json::json!([{"name": "read_file"}]);
        let thinking = serde_json::json!({"type": "enabled", "budget_tokens": 1024});
        let b = build_request_body(
            "claude-opus-5-5",
            Some(256),
            None,
            vec![serde_json::json!({"role": "user", "content": "selam"})],
            Some(tools.clone()),
            Some(thinking.clone()),
            None,
            Some(0.7),
            None,
        );
        assert_eq!(b["tools"], tools);
        assert_eq!(b["thinking"], thinking);
        assert_eq!(b["temperature"], 0.7);
        assert!(b.get("top_p").is_none());
        // max_tokens verilmezse 4096 default.
        let b2 = build_request_body("m", None, None, vec![], None, None, None, None, None);
        assert_eq!(b2["max_tokens"], 4096);
    }

    #[test]
    fn effort_output_config_govdeye_eklenir() {
        let oc = serde_json::json!({"effort": "high"});
        let b = build_request_body(
            "claude-opus-5-5",
            Some(256),
            None,
            vec![serde_json::json!({"role": "user", "content": "selam"})],
            None,
            None,
            Some(oc.clone()),
            None,
            None,
        );
        assert_eq!(b["output_config"], oc);
    }

    #[test]
    fn skip_lines_atlanir() {
        let mut acc = StreamAcc::default();
        assert!(handle_sse_line("", &mut acc).unwrap().is_empty());
        assert!(handle_sse_line(": yorum", &mut acc).unwrap().is_empty());
        assert!(handle_sse_line("event: message_start", &mut acc)
            .unwrap()
            .is_empty());
        assert!(handle_sse_line("data: [DONE]", &mut acc)
            .unwrap()
            .is_empty());
        // Bozuk satır akışı öldürmez, atlanır.
        assert!(handle_sse_line("data: {bozuk", &mut acc)
            .unwrap()
            .is_empty());
        assert!(handle_sse_line("data: 42", &mut acc).unwrap().is_empty());
    }

    #[test]
    fn text_delta_cikarilir() {
        let mut acc = StreamAcc::default();
        let evs = handle_sse_line(
            r#"data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"merhaba"}}"#,
            &mut acc,
        )
        .unwrap();
        assert_eq!(evs.len(), 1);
        assert_eq!(evs[0].text, "merhaba");
    }

    #[test]
    fn usage_cikarilir() {
        let mut acc = StreamAcc::default();
        let evs = handle_sse_line(
            r#"data: {"type":"message_start","message":{"usage":{"input_tokens":12,"output_tokens":0}}}"#,
            &mut acc,
        )
        .unwrap();
        assert_eq!(evs.len(), 1);
        let u = evs[0].usage.as_ref().unwrap();
        assert_eq!((u.input, u.output), (12, 0));
        assert_eq!((u.cache_read, u.cache_write), (None, None));
    }

    #[test]
    fn usage_cache_tokenlari_toplam_inputa_eklenir() {
        let mut acc = StreamAcc::default();
        let evs = handle_sse_line(
            r#"data: {"type":"message_start","message":{"usage":{"input_tokens":12,"output_tokens":1,"cache_read_input_tokens":100,"cache_creation_input_tokens":40}}}"#,
            &mut acc,
        )
        .unwrap();
        let u = evs[0].usage.as_ref().unwrap();
        assert_eq!((u.input, u.output), (152, 1));
        assert_eq!((u.cache_read, u.cache_write), (Some(100), Some(40)));
    }

    #[test]
    fn error_tipi_hata_doner() {
        let mut acc = StreamAcc::default();
        let err = handle_sse_line(
            r#"data: {"type":"error","error":{"message":"kota bitti"}}"#,
            &mut acc,
        )
        .unwrap_err();
        assert_eq!(err, "kota bitti");
    }

    #[test]
    fn tool_use_akisi_birikilir() {
        let acc = acc_of(&[
            r#"data: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"toolu_1","name":"read_file"}}"#,
            r#"data: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\"path\":"}}"#,
            r#"data: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"\"a.ts\"}"}}"#,
        ]);
        let calls = acc.tool_calls();
        assert_eq!(calls.len(), 1);
        assert_eq!(calls[0].id, "toolu_1");
        assert_eq!(calls[0].name, "read_file");
        assert_eq!(
            calls[0].input.get("path").and_then(|v| v.as_str()),
            Some("a.ts")
        );
        // İsimsiz bloklar elenir.
        let acc2 = acc_of(&[
            r#"data: {"type":"content_block_start","index":2,"content_block":{"type":"tool_use","id":"x"}}"#,
        ]);
        assert!(acc2.tool_calls().is_empty());
    }

    #[test]
    fn thinking_akisi_imzali_birikilir() {
        let acc = acc_of(&[
            r#"data: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"önce "}}"#,
            r#"data: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"sonra"}}"#,
            r#"data: {"type":"content_block_delta","index":0,"delta":{"type":"signature_delta","signature":"sig-abc"}}"#,
        ]);
        let th = acc.thinking();
        assert_eq!(th.len(), 1);
        assert_eq!(th[0].thinking, "önce sonra");
        assert_eq!(th[0].signature, "sig-abc");
    }

    /// Faz 7 (P0-B) — birleştirici sözleşmesi: ardışık metin tek olayda toplanır,
    /// `take()` sonrası durum temizlenir; boş metin yutulmaz.
    #[test]
    fn text_batcher_ardisik_metni_birlestirir() {
        let mut b = TextBatcher::default();
        assert!(b.take().is_none());
        assert!(!b.ready());
        b.push("mer");
        b.push("ha");
        b.push("ba");
        // 40 ms'lik pencere dolmadan hazır olmaz, ama birikim tamamdır.
        assert!(!b.ready());
        assert_eq!(b.take().as_deref(), Some("merhaba"));
        // Alındıktan sonra durum temiz: ikinci `take` None.
        assert!(b.take().is_none());
        // Boş parça durumu bozmaz, `since` kurmaz.
        b.push("");
        assert!(b.take().is_none());
        assert!(b.deadline().is_none());
    }

    /// Bayt eşiği dolunca (pencere beklemeden) `ready()` true olur.
    #[test]
    fn text_batcher_bayt_esiginde_hazir_olur() {
        let mut b = TextBatcher::default();
        b.push(&"x".repeat(TEXT_BATCH_MAX_BYTES));
        assert!(b.ready());
        assert_eq!(b.take().map(|s| s.len()), Some(TEXT_BATCH_MAX_BYTES));
    }

    /// Sıra korunur: metin → reasoning → metin dizisinde her metin parçası
    /// kendi `reasoning` olayının önünde/ardında kalır (kanal sırası = akış).
    #[test]
    fn text_batcher_sira_degistiren_olayda_flush_eder() {
        let mut b = TextBatcher::default();
        let mut sent: Vec<String> = Vec::new();
        let mut push = |b: &mut TextBatcher, ev: StreamEvent| {
            if is_text_event(&ev) {
                b.push(&ev.text);
                return;
            }
            if let Some(text) = b.take() {
                sent.push(text);
            }
            sent.push(format!("<{}>", ev.reasoning.unwrap_or_default()));
        };
        // "a" metin, sonra reasoning, sonra "b" metin, sonra done.
        let mut acc = StreamAcc::default();
        for line in [
            r#"data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"a"}}"#,
            r#"data: {"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"düşün"}}"#,
            r#"data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"b"}}"#,
        ] {
            for ev in handle_sse_line(line, &mut acc).unwrap() {
                push(&mut b, ev);
            }
        }
        if let Some(text) = b.take() {
            sent.push(text);
        }
        assert_eq!(
            sent,
            vec!["a".to_string(), "<düşün>".to_string(), "b".to_string()]
        );
    }

    #[test]
    fn stream_acc_bayt_tavani_uygular_ve_utf8_bozmaz() {
        let mut dst = String::new();
        push_capped(&mut dst, "abc", 5);
        assert_eq!(dst, "abc");
        // Kalan 2 bayta tam sığmayan çok baytlı karakter dilimlenmez.
        push_capped(&mut dst, "ğğ", 5); // 'ğ' 2 bayt; ilki sığar, ikincisi sığmaz
        assert_eq!(dst, "abcğ");
        assert!(dst.len() <= 5);
        // Tavan dolunca yeni parça eklenmez.
        push_capped(&mut dst, "x", 5);
        assert_eq!(dst, "abcğ");

        // StreamAcc alanları da tavanı uygular (küçük tavanla dolaylı test).
        let mut acc = StreamAcc::default();
        acc.feed(&serde_json::json!({
            "type": "content_block_delta",
            "index": 0,
            "delta": { "type": "input_json_delta", "partial_json": "123" }
        }));
        assert_eq!(acc.tool_json.get(&0).map(String::as_str), Some("123"));
    }

    #[test]
    fn thinking_delta_anlik_reasoning_eventi_uretir() {
        let mut acc = StreamAcc::default();
        let evs = handle_sse_line(
            r#"data: {"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"hmm"}}"#,
            &mut acc,
        )
        .unwrap();
        assert_eq!(evs.len(), 1);
        assert_eq!(evs[0].reasoning.as_deref(), Some("hmm"));
    }

    // ---- base_url çözümlemesi (resolve_messages_url) ----

    #[test]
    fn resolve_messages_url_varsayilan_resmi_uc_nokta() {
        assert_eq!(
            resolve_messages_url(None).unwrap(),
            "https://api.anthropic.com/v1/messages"
        );
    }

    #[test]
    fn resolve_messages_url_v1_ekini_tamamlar() {
        assert_eq!(
            resolve_messages_url(Some("http://proxy:8080/v1")).unwrap(),
            "http://proxy:8080/v1/messages"
        );
        // Sondaki '/' temizlenir.
        assert_eq!(
            resolve_messages_url(Some("http://proxy:8080/v1/")).unwrap(),
            "http://proxy:8080/v1/messages"
        );
    }

    #[test]
    fn resolve_messages_url_tam_yolu_aynen_korur() {
        assert_eq!(
            resolve_messages_url(Some("https://proxy/v1/messages")).unwrap(),
            "https://proxy/v1/messages"
        );
        assert_eq!(
            resolve_messages_url(Some("https://proxy/v1/messages/")).unwrap(),
            "https://proxy/v1/messages"
        );
    }

    #[test]
    fn resolve_messages_url_host_kokune_v1_messages_ekler() {
        assert_eq!(
            resolve_messages_url(Some("https://api.anthropic.com")).unwrap(),
            "https://api.anthropic.com/v1/messages"
        );
        assert_eq!(
            resolve_messages_url(Some("https://proxy/")).unwrap(),
            "https://proxy/v1/messages"
        );
        assert_eq!(
            resolve_messages_url(Some("  https://proxy  ")).unwrap(),
            "https://proxy/v1/messages"
        );
    }

    #[test]
    fn ağ_parçası_sınırında_bölünen_utf8_bozulmaz() {
        let line = "data: {\"text\":\"ğüşık 😀\"}\n";
        let bytes = line.as_bytes();
        // "ğ" (2 bayt) ortadan bölünecek bir kesim noktası bul.
        let cut = line.find('ğ').unwrap() + 1;
        assert!(cut < bytes.len());
        let mut buf = Vec::new();
        buf.extend_from_slice(&bytes[..cut]);
        assert!(
            drain_sse_lines(&mut buf).is_empty(),
            "yarım satır çıkmamalı"
        );
        buf.extend_from_slice(&bytes[cut..]);
        let lines = drain_sse_lines(&mut buf);
        assert_eq!(lines, vec![line.to_string()]);
        assert!(buf.is_empty());
    }

    #[test]
    fn resolve_messages_url_semayi_reddeder() {
        let err = resolve_messages_url(Some("ftp://host/v1")).unwrap_err();
        assert!(err.contains("şema"), "beklenen mesaj: {err}");
        assert!(resolve_messages_url(Some("file:///etc/passwd")).is_err());
        assert!(resolve_messages_url(Some("data:text/plain,x")).is_err());
    }

    #[test]
    fn resolve_messages_url_kimlik_bilgisi_ve_query_fragment_reddedilir() {
        let err = resolve_messages_url(Some("http://u:p@host")).unwrap_err();
        assert!(err.contains("kimlik bilgisi"), "beklenen mesaj: {err}");
        assert!(resolve_messages_url(Some("https://user@host")).is_err());
        assert!(resolve_messages_url(Some("https://host/v1?x=1")).is_err());
        assert!(resolve_messages_url(Some("https://host/v1#frag")).is_err());
        assert!(resolve_messages_url(Some("")).is_err());
        assert!(resolve_messages_url(Some("   ")).is_err());
        assert!(resolve_messages_url(Some("host/v1")).is_err());
    }
}
