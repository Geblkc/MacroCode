# Changelog

MacroCode Mobile sürüm notları. Sürümleme masaüstünden bağımsızdır (`0.x`).

## Yayınlanmamış

- Faz 2: tüm sağlayıcı istekleri Rust HTTP streaming proxy'sinden (`http_stream` / `http_cancel`) geçiyor; gövde Tauri `Channel` ile parça parça geliyor, WebView CSP `connect-src 'self'`e daraltıldı.
- Faz 2: API anahtarları artık frontend'e hiç yüklenmiyor; yalnızca "kayıtlı mı" bilgisi tutuluyor, isteklere Rust tarafında ekleniyor.
- Faz 2: URL politikası — yalnızca HTTPS; HTTP sadece Ollama için loopback/özel ağ adreslerinde; yönlendirmeler izlenmiyor.
- Faz 2: içerik gelmeden oluşan geçici hatada (ağ, zaman aşımı, 5xx/408) bir kez otomatik yeniden deneme; akış ortası kopmada "Bağlantı koptu" hatası ve kısmi yanıt korunur.
- Faz 2: uygulama arka plana geçince bekleyen DB yazımı diske indirilir ve süren akış güvenli biçimde durdurulur.

- Faz 0: mobil paket için ESLint + Prettier yapılandırması ve `lint`/`format` betikleri.
- Faz 0: kök CI'ya `mobile` işi (lint, format, tsc, vitest, build, cargo fmt/clippy/test).
- Faz 1: oturumlar ve ayarlar `localStorage` yerine SQLite'a (`macrocode.db`, sürümlü şema) yazılıyor; eski kayıtlar ilk açılışta taşınıyor.
- Faz 1: Android'de API anahtarları Android Keystore anahtarıyla AES-GCM şifrelenerek `secrets.enc`'de tutuluyor; eski düz metin `secrets.json` taşınıp siliniyor.
- Faz 1: parola şifreli yedek dışa/içe aktarma (PBKDF2-SHA256 + AES-256-GCM; API anahtarları yedeğe girmez).
- Faz 1: Ayarlar > Veri ve yedekleme kartı — anahtar koruma durumu, yedek al/geri yükle, tüm verileri sil.

## 0.1.0 — 2026-12-29

- Bağımsız Tauri v2 mobil uygulama iskeleti (`com.macrocode.mobile`).
- BYOK çoklu sağlayıcı sohbet: Anthropic, OpenAI, Gemini, OpenRouter, DeepSeek, xAI, Ollama.
- SSE/NDJSON streaming, durdurma, yeniden üretme, oturum listesi, otomatik başlık.
- Markdown render, akıl yürütme bloğu, 5 dil, koyu/açık tema, yazı boyutu.
- Cihaz-içi `secrets.json` anahtar deposu (Android Keystore / iOS Keychain henüz yok).
- Masaüstü companion sekmesi yer tutucu.
