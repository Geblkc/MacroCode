Rust uygulama giriş noktaları (`main.rs`, `lib.rs`) ve Tauri komutları (`commands/`).

Native taraf minimal tutulur: yalnızca keychain, dosya/shell, SQLite, Git, snapshot ve streaming proxy işleri burada. Yeni komut eklenirse `lib.rs` içinde kaydedilmeli ve frontend'den `invoke` ile çağrılmalıdır.
