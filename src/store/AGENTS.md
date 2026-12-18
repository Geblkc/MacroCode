Zustand store'ları: oturumlar, ayarlar, agent aktivitesi, dock, Git, istatistikler ve workspace durumu. `acp.ts` sağ dock ACP panelinin geçici (kalıcı olmayan) oturum/transkript/izin durumunu tutar.

Kalıcı durum `persist` middleware ile saklanır. Store değişikliklerinin yanında `*.test.ts` testi ve gerekirse migrasyon (`sessionPersist.ts`) güncellenmelidir.

Kapsam (scope) kuralı: her oturum `Session.workspace` ile bir klasöre bağlıdır
(`lib/workspaceScope.ts` — saf çekirdek). Klasör geçişinin **tek** yazma yolu
`useSessionStore.ensureActiveForScope`'tur: o klasörün son sohbetine döner, kapsam
boşsa temiz oturum açar. `activateScope` saf kalır (oturum **oluşturmaz**).
**Kalıcılık asla filtrelenmez** — `db.saveSessionsToDb` her zaman tüm oturumları
alır (Rust listede olmayan satırı siler); kapsam yalnız görünüm + çalıştırma
kapıları içindir. Ayrıntı: `docs/WORKSPACE-SCOPE-PLAN.md`.
