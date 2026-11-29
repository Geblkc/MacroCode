MacroCode projesinin kök klasörü. Tauri v2 + React + TypeScript ile yazılmış, BYOK (kendi anahtarını getir) masaüstü AI terminal uygulaması.

Frontend `src/`, native Rust katmanı `src-tauri/`, dokümanlar `docs/`, build ve release betikleri `scripts/` içinde. UI tamamen istemcide çalışır; API anahtarları işletim sistemi keychain'inde tutulur.

Geliştirme: `npm run dev` (tarayıcı), `npm run tauri dev` (masaüstü), `npm test`, `npm run build`. Kurallar için `CONTRIBUTING.md`, güncel mimari için `docs/ARCHITECTURE.md` dosyasına bak.
