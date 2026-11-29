AI sağlayıcı katmanı: 12 sağlayıcının SSE/streaming istemcileri, kayıt defteri, model kataloğu, models.dev eşlemesi, prompt caching, retry ve kullanım hesaplama.

Yeni sağlayıcı eklerken `registry.ts`, yardımcı dosyalar ve testleri güncelle. Anthropic akışı Rust proxy üzerinden, diğerleri WebView fetch + SSE ile çalışır; API anahtarları asla loglanmaz.
