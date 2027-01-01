//! Sağlayıcı ağ katmanı — Rust HTTP streaming proxy.
//!
//! Tüm sağlayıcı istekleri WebView `fetch`'i yerine buradan geçer:
//! - API anahtarı yalnızca Rust tarafında (`SecretState`) okunur, frontend'e dönmez.
//! - Yanıt gövdesi Tauri `Channel<StreamEvent>` ile parça parça aktarılır.
//! - İstek `http_cancel(request_id)` ile iptal edilebilir.
//! - Yalnızca `https`; `http` sadece Ollama için özel/loopback adreslerde.
//! - Yönlendirmeler izlenmez (3xx hata sayılır, başlıklar başka hosta taşınmaz).

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::{Manager, State};
use tokio::sync::Notify;

use crate::secrets::SecretState;

const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
const IDLE_TIMEOUT: Duration = Duration::from_secs(90);
const ERROR_BODY_CAP: usize = 16 * 1024;

#[derive(Default)]
pub struct StreamState(pub Mutex<HashMap<String, Arc<Notify>>>);

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpStreamRequest {
    pub request_id: String,
    pub provider: String,
    pub url: String,
    /// "bearer" | "anthropic" | "gemini-query" | "none"
    pub auth: String,
    #[serde(default)]
    pub headers: Vec<[String; 2]>,
    pub body: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum StreamEvent {
    Chunk {
        data: String,
    },
    Done,
    Error {
        status: Option<u16>,
        code: String,
        message: String,
    },
}

fn error_event(status: Option<u16>, code: &str, message: impl Into<String>) -> StreamEvent {
    StreamEvent::Error {
        status,
        code: code.to_string(),
        message: message.into(),
    }
}

fn valid_provider(provider: &str) -> bool {
    !provider.is_empty()
        && provider.len() <= 64
        && provider
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

fn is_loopback_or_private(host: &str) -> bool {
    if host.eq_ignore_ascii_case("localhost") || host == "::1" || host == "[::1]" {
        return true;
    }
    let Ok(ip) = host.parse::<std::net::IpAddr>() else {
        return false;
    };
    match ip {
        std::net::IpAddr::V4(v4) => v4.is_loopback() || v4.is_private() || v4.is_link_local(),
        std::net::IpAddr::V6(v6) => v6.is_loopback() || (v6.segments()[0] & 0xfe00) == 0xfc00,
    }
}

/// URL politikası: https zorunlu; http yalnızca Ollama + yerel/özel ağ.
fn validate_url(provider: &str, raw: &str) -> Result<reqwest::Url, String> {
    let url = reqwest::Url::parse(raw).map_err(|_| "invalid-url".to_string())?;
    if url.username() != "" || url.password().is_some() {
        return Err("invalid-url".into());
    }
    match url.scheme() {
        "https" => Ok(url),
        "http" if provider == "ollama" => {
            let host = url.host_str().unwrap_or("");
            if is_loopback_or_private(host) {
                Ok(url)
            } else {
                Err("insecure-url".into())
            }
        }
        _ => Err("insecure-url".into()),
    }
}

fn add_gemini_key(url: &mut reqwest::Url, key: &str) {
    let existing: Vec<(String, String)> = url
        .query_pairs()
        .filter(|(k, _)| k != "key")
        .map(|(k, v)| (k.into_owned(), v.into_owned()))
        .collect();
    url.query_pairs_mut().clear();
    for (k, v) in existing {
        url.query_pairs_mut().append_pair(&k, &v);
    }
    url.query_pairs_mut().append_pair("key", key);
}

fn apply_auth(
    request: &HttpStreamRequest,
    url: &mut reqwest::Url,
    headers: &mut reqwest::header::HeaderMap,
    key: &str,
) -> Result<(), String> {
    use reqwest::header::{HeaderName, HeaderValue};
    let mut set = |name: &str, value: &str| -> Result<(), String> {
        let n = HeaderName::from_bytes(name.as_bytes()).map_err(|_| "invalid-header")?;
        let v = HeaderValue::from_str(value).map_err(|_| "invalid-header")?;
        headers.insert(n, v);
        Ok(())
    };
    match request.auth.as_str() {
        "none" => Ok(()),
        "bearer" => set("authorization", &format!("Bearer {key}")),
        "anthropic" => {
            set("x-api-key", key)?;
            set("anthropic-version", "2023-06-01")
        }
        "gemini-query" => {
            add_gemini_key(url, key);
            Ok(())
        }
        _ => Err("invalid-auth".into()),
    }
}

fn build_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .connect_timeout(CONNECT_TIMEOUT)
        .redirect(reqwest::redirect::Policy::none())
        .user_agent("MacroCode-Mobile")
        .build()
        .map_err(|e| format!("client: {e}"))
}

async fn run_stream(
    request: HttpStreamRequest,
    on_event: Channel<StreamEvent>,
    secrets: HashMap<String, String>,
    client: reqwest::Client,
) {
    if !valid_provider(&request.provider) {
        let _ = on_event.send(error_event(None, "invalid", "invalid-provider"));
        return;
    }
    let mut url = match validate_url(&request.provider, &request.url) {
        Ok(u) => u,
        Err(code) => {
            let _ = on_event.send(error_event(None, &code, code.clone()));
            return;
        }
    };

    let mut headers = reqwest::header::HeaderMap::new();
    if request.auth != "none" {
        let Some(key) = secrets.get(&request.provider) else {
            let _ = on_event.send(error_event(None, "no-key", "no-key"));
            return;
        };
        if let Err(code) = apply_auth(&request, &mut url, &mut headers, key) {
            let _ = on_event.send(error_event(None, &code, code.clone()));
            return;
        }
    }
    for [name, value] in &request.headers {
        let Ok(n) = reqwest::header::HeaderName::from_bytes(name.as_bytes()) else {
            continue;
        };
        let Ok(v) = reqwest::header::HeaderValue::from_str(value) else {
            continue;
        };
        headers.insert(n, v);
    }

    let response = match client
        .post(url)
        .headers(headers)
        .body(request.body.clone())
        .send()
        .await
    {
        Ok(res) => res,
        Err(err) => {
            let (code, msg) = if err.is_timeout() {
                ("timeout", "timeout".to_string())
            } else {
                ("network", format!("network: {err}"))
            };
            let _ = on_event.send(error_event(None, code, msg));
            return;
        }
    };

    let status = response.status();
    if !status.is_success() {
        let mut body = Vec::new();
        let mut stream = response.bytes_stream();
        while let Some(Ok(chunk)) = stream.next().await {
            let remaining = ERROR_BODY_CAP.saturating_sub(body.len());
            if remaining == 0 {
                break;
            }
            let take = chunk.len().min(remaining);
            body.extend_from_slice(&chunk[..take]);
        }
        let text = String::from_utf8_lossy(&body).into_owned();
        let _ = on_event.send(error_event(
            Some(status.as_u16()),
            "http",
            text.trim().to_string(),
        ));
        return;
    }

    let mut stream = response.bytes_stream();
    loop {
        let next = tokio::time::timeout(IDLE_TIMEOUT, stream.next()).await;
        match next {
            Err(_) => {
                let _ = on_event.send(error_event(None, "timeout", "timeout"));
                return;
            }
            Ok(None) => {
                let _ = on_event.send(StreamEvent::Done);
                return;
            }
            Ok(Some(Err(err))) => {
                let _ = on_event.send(error_event(None, "stream", format!("stream: {err}")));
                return;
            }
            Ok(Some(Ok(bytes))) => {
                let data = String::from_utf8_lossy(&bytes).into_owned();
                if on_event.send(StreamEvent::Chunk { data }).is_err() {
                    // Frontend kanalı kapanmış — akışı bırak
                    return;
                }
            }
        }
    }
}

/// Akışı başlatır; olaylar `on_event` kanalından gelir. Komut hemen döner.
#[tauri::command]
pub async fn http_stream(
    request: HttpStreamRequest,
    on_event: Channel<StreamEvent>,
    state: State<'_, StreamState>,
    secret_state: State<'_, SecretState>,
    app: tauri::AppHandle,
) -> Result<(), String> {
    if !valid_provider(&request.provider) {
        return Err("invalid-provider".into());
    }
    if request.request_id.is_empty() || request.request_id.len() > 128 {
        return Err("invalid-request-id".into());
    }
    let secrets = secret_state
        .0
        .lock()
        .map_err(|_| "state poisoned".to_string())?
        .clone();
    let client = build_client()?;
    let cancel = Arc::new(Notify::new());
    {
        let mut map = state.0.lock().map_err(|_| "state poisoned".to_string())?;
        map.insert(request.request_id.clone(), cancel.clone());
    }
    let request_id = request.request_id.clone();
    let handle = tauri::async_runtime::spawn(async move {
        tokio::select! {
            _ = run_stream(request, on_event, secrets, client) => {}
            _ = cancel.notified() => {}
        }
    });
    // Görev bittiğinde kayıt temizlenir; ayrıca iptal edilebilmesi için kalır.
    tauri::async_runtime::spawn(async move {
        let _ = handle.await;
        if let Some(stream_state) = app.try_state::<StreamState>() {
            if let Ok(mut map) = stream_state.0.lock() {
                map.remove(&request_id);
            }
        }
    });
    Ok(())
}

/// Süren bir akışı iptal eder.
#[tauri::command]
pub fn http_cancel(request_id: String, state: State<'_, StreamState>) -> Result<(), String> {
    let map = state.0.lock().map_err(|_| "state poisoned".to_string())?;
    if let Some(cancel) = map.get(&request_id) {
        cancel.notify_waiters();
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn url_policy_requires_https_except_private_ollama() {
        assert!(validate_url("openai", "https://api.openai.com/v1/chat/completions").is_ok());
        assert!(validate_url("openai", "http://api.openai.com/v1").is_err());
        assert!(validate_url("ollama", "http://localhost:11434/api/chat").is_ok());
        assert!(validate_url("ollama", "http://192.168.1.20:11434/api/chat").is_ok());
        assert!(validate_url("ollama", "http://example.com/api/chat").is_err());
        assert!(validate_url("ollama", "http://8.8.8.8/api/chat").is_err());
        assert!(validate_url("openai", "ftp://x").is_err());
        assert!(validate_url("openai", "https://user:pass@example.com").is_err());
    }

    #[test]
    fn gemini_key_is_replaced_not_duplicated() {
        let mut url =
            reqwest::Url::parse("https://g.googleapis.com/v1beta/models/x:stream?alt=sse&key=old")
                .unwrap();
        add_gemini_key(&mut url, "new");
        assert_eq!(url.query_pairs().filter(|(k, _)| k == "key").count(), 1);
        assert_eq!(
            url.query_pairs().find(|(k, _)| k == "key").unwrap().1,
            "new"
        );
        assert!(url.query_pairs().any(|(k, v)| k == "alt" && v == "sse"));
    }

    #[test]
    fn auth_headers_are_injected() {
        use reqwest::header::HeaderMap;
        let mut url = reqwest::Url::parse("https://api.openai.com/v1/chat/completions").unwrap();
        let mut headers = HeaderMap::new();
        let req = HttpStreamRequest {
            request_id: "r".into(),
            provider: "openai".into(),
            url: url.to_string(),
            auth: "bearer".into(),
            headers: vec![],
            body: "{}".into(),
        };
        apply_auth(&req, &mut url, &mut headers, "sk-test").unwrap();
        assert_eq!(headers.get("authorization").unwrap(), "Bearer sk-test");

        let mut headers = HeaderMap::new();
        let req = HttpStreamRequest {
            auth: "anthropic".into(),
            ..req
        };
        apply_auth(&req, &mut url, &mut headers, "sk-ant").unwrap();
        assert_eq!(headers.get("x-api-key").unwrap(), "sk-ant");
        assert_eq!(headers.get("anthropic-version").unwrap(), "2023-06-01");

        let mut headers = HeaderMap::new();
        let req = HttpStreamRequest {
            provider: "gemini".into(),
            auth: "gemini-query".into(),
            url: "https://g.example/models/x:stream?alt=sse".into(),
            ..req
        };
        let mut gurl = reqwest::Url::parse(&req.url).unwrap();
        apply_auth(&req, &mut gurl, &mut headers, "AIza").unwrap();
        assert_eq!(
            gurl.query_pairs().find(|(k, _)| k == "key").unwrap().1,
            "AIza"
        );
    }
}
