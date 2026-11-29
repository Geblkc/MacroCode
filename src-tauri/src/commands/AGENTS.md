Tauri komutları: keystore, db, fs, exec, git, mcp, paths, proc_tree, proxy, snapshots, stream, tool_output, updater.

Her komut frontend'e `invoke` ile açılır ve izin (`capabilities/default.json`) gerektirir. Yazma/çalıştırma komutlarında doğrulama ve hata yönetimi zorunludur; secret'lar asla döndürülmez veya loglanmaz.
