# MacroCode Mobile

MacroCode'un mobil sürümü — **kendi klasöründe bağımsız** bir Tauri v2 + React + TypeScript projesi. Masaüstü uygulamasının kaynak koduna bağımlı değildir; kendi build'i ve npm paketi vardır.

## Ne var (0.1.0)

- **Sohbet sekmesi:** BYOK çoklu sağlayıcı akışı — Anthropic, OpenAI, Gemini, OpenRouter, DeepSeek, xAI, Ollama (yerel).
- Gerçek SSE/NDJSON streaming, durdurma, yeniden oluşturma, oturum listesi, otomatik başlık, markdown render (kod bloğu, liste, alıntı, bağlantı), akıl yürütme bloğu.
- 5 dil (TR/EN/DE/FR/ES), koyu/açık tema, yazı boyutu.
- Sağlayıcı başına API anahtarı + özel taban URL. Tauri'de anahtarlar uygulama veri dizinindeki `secrets.json` içinde (Unix `0600`, uygulama kum havuzu) tutulur; tarayıcı önizlemesinde `localStorage` kullanılır ve Ayarlar bunu açıkça uyarır.
- **Masaüstü sekmesi:** Masaüstü MacroCode companion deneyimi için ayrılmış yüzey (şu an "yakında" ekranı).

## Henüz yok (sonraki adımlar)

- Masaüstü Remote Bridge: eşleştirme (QR), şifreli WebSocket, canlı oturum/onay yönetimi.
- Telefonda çoklu ajan / takım delegasyonu ve araç kullanımı (HTTP MCP).
- Android Keystore / iOS Keychain entegrasyonu (arayüz hazır: `secret_get/set/delete`).
- WebView CORS'un sorun çıkardığı sağlayıcılar için Rust HTTP akış proxy'si (masaüstündeki `stream_anthropic` benzeri).

## Geliştirme

```bash
cd mobile
npm install        # .npmrc: legacy-peer-deps=true (vitest 4 peer çözümü)
npm run dev        # tarayıcı önizlemesi — http://localhost:1421
npm test           # saf ayrıştırıcı testleri (SSE, NDJSON, markdown)
npm run build      # tsc --noEmit + vite build → dist/
```

### Masaüstü önizlemesi (Tauri host)

```bash
cd mobile
npx tauri dev
```

### Android

Gereksinimler: Android Studio / SDK (ANDROID_HOME), NDK, JDK 17+, `rustup target add aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android`.

```bash
cd mobile
npx tauri android init     # src-tauri/gen/android üretilir (git ignored)
npx tauri android dev      # bağlı cihaz/emülatörde çalıştır
npx tauri android build    # APK/AAB
```

### iOS

macOS + Xcode gerekir. `npx tauri ios init` → `npx tauri ios dev`.

## Mimari

```
mobile/
├── src/
│   ├── App.tsx                 # sekme yönlendirme, tema/dil, anahtar yükleme
│   ├── components/             # ChatScreen, Composer, MessageBubble, Markdown, Sheet'ler, DesktopScreen
│   ├── lib/
│   │   ├── providers.ts        # sağlayıcı kayıt defteri + SSE/NDJSON akış istemcileri
│   │   ├── chat.ts             # oturum turu: mesaj ekle → streamChat → store güncelle
│   │   ├── markdown.ts         # bağımlılıksız blok/satır-içi ayrıştırıcı (HTML yorumlamaz)
│   │   └── clipboard.ts, errors.ts
│   ├── platform/               # tauri.ts (invoke/isTauri), secureStore.ts, openExternal.ts
│   ├── store/                  # zustand: settings (persist), session (persist), ui
│   ├── i18n/                   # 5 dilli mobil sözlük (tr kaynak)
│   └── styles/global.css       # tema token'ları, safe-area, dokunmatik hedefler
└── src-tauri/
    ├── tauri.conf.json         # kimlik: com.macrocode.mobile, port 1421
    ├── capabilities/default.json
    └── src/
        ├── lib.rs, main.rs
        └── secrets.rs          # secret_get / secret_set / secret_delete
```

### Güvenlik

- API anahtarları `settings` persist'ine dahil **edilmez** (`partialize` dışında); yalnızca bellekte ve platform deposunda tutulur.
- Markdown ham HTML'i yorumlamaz; bağlantılar yalnızca `http(s)` şemasıyla ve sistem tarayıcısında açılır.
- CSP yalnızca `self` + harici `https/http/ws` bağlantısına izin verir; script `self` ile sınırlıdır.

## Masaüstü deposuyla ilişki

`/mobile` kendi npm paketini, kilit dosyasını ve Tauri projesini taşır. Kök CI yalnızca masaüstü `src/` ve `src-tauri/` hedeflerini çalıştırır; mobil işler için ayrı bir CI işi eklenmesi ileride yapılacak. Kök `.gitignore` ve `.prettierignore` mobil üretilen klasörleri (`mobile/src-tauri/gen`, `target` vb.) dışlar.
