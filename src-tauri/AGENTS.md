Tauri v2 native katmanı: Rust kaynak kodu (`src/`), izinler (`capabilities/`), uygulama ikonları (`icons/`), örnekler ve `tauri.conf.json`.

Rust tarafı minimal tutulur; native API'ler (keychain, SQLite, fs, shell, proxy) buradadır. `target/`, `gen/` ve `bundles/` üretilmiş klasörlerdir, elle düzenlenmez.

`npm run tauri dev` / `npm run tauri build` ile çalıştırılır; `Cargo.toml` değişikliklerinde `Cargo.lock` güncellenmelidir.
