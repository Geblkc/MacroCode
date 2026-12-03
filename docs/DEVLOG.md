## 2026-12-03 — v1.3.0 sürüm hazırlığı

- Sürüm `1.2.5` → `1.3.0`: `package.json`, `package-lock.json`,
  `src-tauri/Cargo.toml`, `Cargo.lock`, `src-tauri/tauri.conf.json`.
- Yayın notları `docs/releases/v1.3.0.md` düz yazı olarak hazırlandı (emoji
  kullanılmadı); `CHANGELOG.md` girdisi eklendi. Güvenlik denetim raporu repoya
  alınmadı.
- Doğrulama: `npm test` 993/993 (104 dosya), `tsc`, `lint`, `format:check`,
  `build`, `check:secrets` temiz; Rust motor kodu v1.2.5'ten beri değişmedi.

## 2026-12-02 — Alt durum çubuğu (StatusBar) tamamen kaldırıldı

Kullanıcı talebi: app'in en altındaki çubuk gereksiz görünüyor, kaldırılmasını
istedi; **bilgilerin başka yere taşınmasını istemedi**.

- `components/StatusBar.tsx` **silindi** (provider, model, mod, bağlam ölçer,
  token ↑↓, maliyet, bekleyen onay, streaming rozeti, onay modu, MCP sayacı,
  workspace/klasör, Geçmiş/Bağlam/Değişiklikler rozetleri). Hepsi başka
  yüzeylerde zaten mevcuttu: InputBar (model + mod + aktivite şeridi), sol ray,
  sağ dock sekmeleri, Titlebar (workspace rozeti + Bağlam düğmesi).
- `App.tsx`: `<StatusBar/>` + 6 `status*` callback'i (pending/workspace/compact/
  git/context/history) ve import kaldırıldı. App ağacında yerlerine bir şey
  eklenmedi — composer aynı yerde kaldı, uygulama 26px kısalır.
- Stiller: `.statusbar`, `.sb-*` (shell.css), `.sb-git*` (git.css), `.sb-context/
  .sb-history` (context.css) kuralları, `--h-statusbar` / `--status-h`
  token'ları ve `global.css` reduced-motion `.sb-run-spinner` girdileri silindi.
  `toast.css` offset'i `--h-statusbar`'a bağlıydı → `bottom: var(--sp-4)`.
- i18n: StatusBar'a özel 23 `status.*` anahtarı 5 lokalden kaldırıldı
  (`status.retrying`, `status.gitDirty`, `status.contextTitle` başka yerde
  kullanıldığı için **korundu**). `i18n.test.ts` çoğul örneği
  `status.pendingCount` → `sessionHistory.messages` olarak güncellendi.
- Yorumlar: StatusBar'dan söz eden 4 yorum satırı (Rail/session/App) gerçeğe
  uyduruldu.
- Doğrulama: `tsc`, lint, build, `format:check` ve **993 test** temiz; kod
  tabanında `StatusBar`/`.sb-`/`--h-statusbar` referansı kalmadı.

# MacroCode — Değişiklik Raporu

> Bu dosya, MacroCode projesinde **yapılan tüm işlemlerin tarihli kaydıdır**.
> Güncel mimari için bkz. `ARCHITECTURE.md` (o dosya tarihsiz, sadece mevcut durumu anlatır).
> Son güncelleme: 2026-12-02

**Kural:** Koda dokunan her işlem buraya tarih + kapsam + doğrulama ile eklenir.
`ARCHITECTURE.md`'ye sadece mimari sonucu yansıtılır.

---

## 2026-12-02 — Titlebar sağ düğmesi artık Bağlam panelini açıyor

Kullanıcı talebi: sağ üstteki ayarlar girişinin işlevi değiştirilsin —
bağlam ekranını açsın.

- `components/Titlebar.tsx`: `onOpenSettings` prop'u kaldırıldı, yerine
  `onOpenContext`. Düğme ikonu `settings` → `bar-chart`; title/aria-label
  `status.contextTitle` (5 dilde mevcut anahtar).
- `App.tsx`: sağ üst düğme `useDockStore.openAt('context')` ile Bağlam
  sekmesini açar. Ayarların diğer girişleri (ray dişlisi, sidebar footer)
  **korundu** → ayarlara erişim kaybolmadı.
- Doğrulama: 1280×820'de düğme tıklaması sağ dock'ta Bağlam sekmesini açtı
  (gerçek token/maliyet/model kullanımı/ görev verileriyle).

## 2026-12-02 — Yeni arayüz · Faz 6: Poliş, erişilebilirlik ve performans

Önceki fazlardaki yeni yüzeylerin son ayarı. **Davranış değişmedi** — yalnızca
erişilebilirlik, i18n ve yüksek yük önlemleri eklendi.

- **Klavye ile sekme gezinmesi:** `nextTabIndex` (ayarlar/segmented ile aynı
  saf kural) hem sağ dock şeridinde hem Agent Manager filtrelerine bağlandı:
  ↑↓/←→ bir sonraki/önceki, Home/End başa/sona; roving `tabIndex` + odağın
  yeni sekmeye taşınması. `dock-content` ve `am-content` `role="tabpanel"`,
  `aria-controls`/`aria-labelledby` ile bağlandı.
- **ARIA etiketleri:** dock başlığındaki ikon düğmelere (yenile/kapat)
  `aria-label`; dekoratif ikonlar `aria-hidden`; Agent Manager kart
  aksiyonlarına düğme adı + oturum adı.
- **Görünmez durum göstergesi düzeltildi:** `.pulse-dot` (prototipten alınmış
  sınıf) tanımsız kalmıştı — çalışan ajan rozetindeki nabız noktası hiç
  görünmüyordu. `styles/agent-manager.css` ile tanımlandı.
- **Uzun konuşma penceresi:** `windowTurns` (saf, `lib/turns.ts`) son **100**
  turu çizer; "N daha eski mesajı göster" her tıkta 100 tur ekler. Yeni içerik
  üste girince görünüm konumu korunur, alta yapışık oturumda ise sona dönülür.
  Oturum değişince pencere sıfırlanır. (2 yeni testi.)
- **Performans:** Agent Manager türetmesi 120 ms'de bir çalışır (streaming her
  token'da oturum dizisini değiştirir), kartlar `memo`, saat tik'i yalnız
  çalışan ajan varken 1 saniyeye kurulur. `MessageLine`/turn bileşenleri zaten
  memo; `perfMark` noktaları korundu.
- **`prefers-reduced-motion`:** genel kurala ek olarak `.pulse-dot` ve `.spin`
  animasyonsuz; nabız noktası statik opaklıkla görünür.
- **i18n:** 5 dilde `terminal.showOlder` anahtarı (İngilizce çoğul nesnesi).
- Doğrulama: **993 test** (104 dosya), tsc/lint/build/format temiz. 1280×820
  ve 1600×1000'de yüksek kontrast görseli, 900×600 yatay taşma yok; klavye
  gezinmesi (ArrowRight + odağın yerini bulması) ve düğme etiketleri ölçüldü.

## 2026-12-02 — Yeni arayüz · Faz 5: Agent Manager

Amaç: prototipin "Mission control" görünümünü gerçek oturum verisiyle
uygulamak. **Mock kart/saat/komut yok**; durumlar çalışma zamanı sinyallerinden
gelir.

- **Saf türetme (`lib/agentManager.ts`):** `buildAgentCards`,
  `buildActivityFeed`, `countByStatus`, `filterAgentCards`, `approvalPreview`,
  `formatDuration`, `formatClock`. Durum önceliği: `agentActivity`/streaming →
  **çalışıyor**, bekleyen onay → **inceleme**, diğerleri → **tamamlandı**.
  Kartlar durum + son aktiviteye göre sıralanır; ilk 50 kart, fazlası "daha
  fazla göster" ile açılır (yeni bağımlılık/sanallaştırma yok).
- **Aktivite akışı:** araç sonuçları (sistem mesajları), bekleyen onaylar ve
  çalışan ajan fazı; saatler gerçek mesaj/onay zaman damgasıdır.
- **Görünüm geçişi:** rail'e **Ajanlar** düğmesi eklendi; ana kolon sohbet /
  Agent Manager arasında geçiş yapar. State App'te yerel (`WorkspaceView`),
  kalıcı değil — mevcut kısayollar ve callback imzaları değişmedi.
- **Kart aksiyonları:** "Aç" aktif oturumu ayarlayıp sohbete geçer; "Çıktılar"
  sağ dock'ta ilgili oturumun artifacts panelini açar; "Durdur" **oturum
  kimliğiyle** `abortStream` + `abortAgent` çağırır (aktif oturum bağımsız).
  İnceleme kartındaki "Onayları gör" sohbete götürür — toplu onay yerine
  mevcut tek-kart onay akışı korunur (M1 güvenlik kararı).
- `runId` guard'ı `agentActivity` store'da korunur: eski turun geç temizliği
  yeni kartın fazını bozmaz (birim testi var).
- i18n: 5 dilde `rail.agents` + 24 `agentManager.*` anahtarı; sayaçlı
  anahtarlar İngilizcede çoğul nesnesi (i18n parite testi geçti).
- Doğrulama: **991 test** (104 dosya; yeni `lib/agentManager.test.ts` 13 test),
  `tsc`, lint, build, `format:check` temiz. 1280×820'de 4 kart (2 çalışan +
  1 inceleme + 1 tamamlandı), filtrelerde gerçek sayılar, 5 satırlık akış;
  900×600'de yatay taşma yok. Kart "Aç" sohbet görünümüne geçti.

## 2026-12-02 — Yeni arayüz · Faz 4: Artifacts dock (çıktılar, değişiklikler, terminal)

Amaç: prototipin sağ dock'unu gerçek oturum verisiyle doldurmak — **mock kart
yok**. Faz 3'te eklenen turn kartları sohbette kalır; dock aynı verinin
oturum geneli görünümünü sunar.

- **Sekmeler:** `git` → `changes` (aynı `GitPanel`); yeni `artifacts`,
  `browser`, `terminal` sekmeleri. Sıra: Çıktılar · Değişiklikler · Tarayıcı ·
  Terminal · Bağlam · Geçmiş.
  - `store/dock.ts`: `DOCK_TABS`, `normalizeDockTab` ve persist `merge`.
    Eski kayıtlı `git` değeri `changes`'e taşınır; bozuk değer ilk sekmeye
    düşer. `DockTab` tipi genişledi.
  - Rail'e **Çıktılar** ve **Terminal** düğmeleri eklendi; mevcut
    `toggleAt` semantiği korunur (rozetlerle tek kaynak).
  - Dar dock'ta altı sekme taşar: şerit yatay kayar ve aktif sekme
    `scrollIntoView` ile görünür tutulur (klavye/rail ile açılan sekme
    ekran dışında kalmaz).
- **Artifacts paneli (`components/dock/ArtifactsPane.tsx`):** başlık + oturum
  adı + ilerleme halkası (tamamlanan/toplam görev), plan adımları
  (`deriveTodoState`), değişen dosyalar (`collectChangedFiles`), snapshot
  walkthrough (`create_snapshot` çıktısı → "Geri yükle") ve mesaj ekleri.
  Veri yoksa bölüm çizilmez; tamamen boşsa dürüst boş durum.
- **Saf türetme (`lib/artifacts.ts`):** `collectSnapshots`,
  `collectCommands`, `collectImages`, `countPatches`,
  `buildSessionArtifacts`, `artifactProgress`. Görev/dosya listesi
  `useSessionInsights` ile **aynı** kaynaktan gelir (TaskPanel ile tutarlı).
  `parseSnapshotRef` yeniden kullanılır; snapshot kimliği 12 karakterlik
  önektir, Rust tarafı önek eşleşmesini destekler.
- **Terminal paneli:** yeni shell yok; yalnız `exec`/`exec_readonly`
  sonuçlarının son 20 tanesi salt okunur gösterilir.
- **Tarayıcı paneli:** gerçek tarayıcı alt ajanı olmadığı için iframe/URL
  uydurulmaz; CSP `frame-src 'none'` korunur, boş durum gösterilir.
- **Geri yükleme:** Artifacts'taki snapshot düğmesi App'teki mevcut
  `ConfirmDialog` akışını (`turnRestoreSnapshot`) kullanır.
- i18n: 5 dilde `dock.tab.*`, `artifacts.*`, `browser.*`, `terminalPanel.*`,
  `rail.artifacts/terminal` anahtarları. Eski `terminal.*` sohbet anahtarlarıyla
  çakışmaması için panel anahtarları `terminalPanel.*` adlandırıldı.
- Doğrulama: **978 test** (2 yeni dosya: `lib/artifacts.test.ts`,
  `store/dock.test.ts`), `tsc`, lint, build, `format:check` temiz.
  1280×820'de plan/dosya/snapshot/ilerleme gerçek veriyle çizildi; snapshot
  "Geri yükle" onay diyaloğunu açtı; 900×600'de dock overlay olarak açıldı.

## 2026-12-02 — Yeni arayüz · Faz 3 düzeltmeleri (diff, snapshot geri yükleme, başlık)

Önceki incelemede bulunan üç sorun giderildi.

- **Diff kartı hiç görünmüyordu:** `Terminal` turdaki **son** çıktılı aracı
  seçiyordu; normal akış `propose_patch → create_snapshot` olduğu için son araç
  snapshot oluyor ve diff kayboluyordu. Ayrıca kartlar yalnız son assistant
  turunda çiziliyor, yeni mesaj gelince eski bilgi siliniyordu.
  - `lib/turns.ts`: `findDiffPreview` / `findSnapshotRef` (saf, geriye tarama).
    İki kart birbirinden **bağımsız**; `edit_file` de diff kaynağı.
  - `Terminal`: `turnArtifacts` haritası — her asistan turu kendi kartlarını
    taşır; bekleyen onay şeridi yalnız son turda (kuyruk tekil).
  - 5 yeni birim testi (`lib/turns.test.ts`, toplam 34).
- **Snapshot geri yükleme ölü koddu:** `onInspectChanges` her zaman dolu olduğu
  için `onRestoreSnapshot` hiç kullanılmıyordu. `CheckpointBar`'a `onRestore`
  prop'u + "Geri Yükle" düğmesi eklendi; mevcut `ConfirmDialog` onay akışı
  (`snapshot.restoreTitle/Message`) çalışıyor. "Geri al" yalnız son turda
  (uzağındaki bir snapshot için "son yamayı geri al" yanıltıcı olurdu).
- **Görev başlığı kelime ortasında kesiliyordu:** `TaskHeader`'daki
  `slice(0, 120)` kaldırıldı; `.task-head h1` 2 satır `line-clamp` + ellipsis,
  tam metin `title` niteliğinde.
- Doğrulama: `tsc --noEmit`, `turns.test` 34/34; 1280×820'de diff + checkpoint
  birlikte görünüyor, sonraki mesajlardan sonra da kalıyor; "Geri Yükle"
  onay diyaloğunu açıyor.

## 2026-12-02 — Yeni arayüz · Dar ekranda dock kaplaması (sıkışıklık düzeltmesi)

Amaç: 1180px altında sağ dock açıkken sohbetin aşırı daralmasını gidermek.

- **Sorun:** `821–1180px` aralığında dock grid sütununda kalıyordu. 900×600'de
  rail 52 + sidebar 200 + dock 372 → sohbet kolonu **276px**; composer üç
  satıra kırılıyor, alt araç çubuğu sarıyordu.
- **`styles/dock.css`:** kaplama (overlay) eşiği `820px` → **`1180px`**.
  Bu genişliklerde dock artık grid sütunu tüketmez; sohbet tam genişlikte
  kalır, dock sağdan sohbetin üzerine açılır (`z-index: 80`, gölge).
  - Kaplama modunda genişlik satır içi `style.width`'ten gelir; `max-width:
    90vw` ile dar pencerede ekranı tamamen kaplaması engellenir.
  - Kaplama modunda sürükleme tutamacı gizlenir (grid dışında anlamsız).
- Ölçüm (dock açık): 900px → sohbet **276 → 648px**, composer 3 satır → 1
  satır · 1024px → 700px · 1180px → 856px · ≥1281px grid davranışı aynı.
- Doğrulama: 1600/1280/1180/1024/900 genişliklerinde ekran görüntüsü; yatay
  taşma yok (`scrollWidth === clientWidth`); `npm run format:check` temiz.

## 2026-12-01 — Yeni arayüz · Faz 3: sohbet görünümü (turn yapısı)

Amaç: prototipin sohbet yüzeyini uygulamak — görev başlığı, konuşma turları,
araç akışı, diff ve checkpoint kartları. **Motor değişmedi:** timeline,
`MessageLine` memo'su, streaming throttle, arama, onay akışı ve `aria-live`
aynen çalışıyor; yalnızca **sunum** katmanı gruplandı.

- **`lib/turns.ts` (yeni, saf):**
  - `buildTurns(lines)` — düz görünüm satırlarını konuşma turlarına böler.
    Kurallar: kullanıcı satırı her zaman yeni tur açar; süren bir asistan
    turundaki sistem/hata satırları o turda kalır (her hata yeni tur açmaz);
    ardışık araç satırları tek `tools` segmentinde toplanır.
  - `parsePatchPreview(output)` — `makePreview` çıktısını **gerçek** yapısal
    diff satırlarına çevirir (yol, `+/-` sayıları, hunk satır numarası, kırpma).
  - `parseSnapshotRef(output)` — `create_snapshot` çıktısından snapshot id/etiket.
    Desen dilden bağımsızdır (`:` sonrası ilk `·`-parçası) — 5 dilde çalışır.
  - 29 birim testi (`lib/turns.test.ts`).
- **`components/agent/` (yeni):**
  - `TaskHeader` — oturumun ilk kullanıcı mesajından başlık, `createdAt`'ten
    başlangıç saati, gerçek mod/model, git dalı, `useSessionInsights`'tan dosya
    sayısı, `deriveTodoState` ilerlemesi, gerçek bekleyen onay sayısı.
  - `AgentTurn` — avatar + başlık + saat + model etiketi + kopyala/yeniden
    oluştur; kullanıcı/asistan/**sistem** rolleri ayrı (sistem satırı "Sen" demez).
  - `ToolStream` — kompakt araç satırları (gerçek `ToolEvent` durumundan);
    satıra tıklayınca o aracın **tam kartı** açılır (çıktı kaybolmaz).
  - `DiffCard` — `parsePatchPreview` çıktısını çizer; "İncele" → Changes dock.
  - `CheckpointBar` — snapshot varsa "kaydedildi · geri alınabilir"; yoksa
    bekleyen yama sayısıyla "onay bekliyor". İkisi de yoksa **çizilmez**.
- **`MessageLine`:** `variant="turn"` eklendi — turn içinde gutter/meta sütunu
  yok, işaret satır içi rozet; `row` davranışı birebir korundu. Memo
  karşılaştırmasına `variant` eklendi.
- **`Terminal`:** render turn yapısına geçti. **Korunanlar:** timeline +
  `timelineModel` önbelleği, `messageViewCache`, arama (`Ctrl+F`, `data-line-key`,
  `match-hit`/`match-current`), yapışma/scroll davranışı, `content-visibility`
  deneyi (`.terminal-view-cv > .turn`), onay kartları, toplu onay barı, görev
  paneli, `perfRecordTerminal`. `aria-live` yalnız konuşma bölgesine alındı —
  görev başlığı her deltada yeniden duyurulmaz.
- **`App.tsx`:** turn kartları için gerçek köprüler — `turnUndoPatch`
  (`undoLastPatch` + git yenileme), `turnInspectChanges` (`dock.openAt('git')`),
  `turnRestoreSnapshot` (mevcut `ConfirmDialog` onay akışı + `restoreSnapshot`).
- **`styles/turn.css` (yeni, ~620 satır):** `.task-head`, `.turn*`, `.tool-stream`,
  `.diff-card`, `.checkpoint`, `.turn-foot` — prototip ölçüleriyle, tamamı mevcut
  token'lardan. `prefers-reduced-motion` ve `≤860px` kuralları dahil.
- **Token:** `--col-warn-rgb` / `--col-err-rgb` eklendi (normal + yüksek kontrast).
  Tint'ler `rgb(var(--x-rgb) / alpha)` ile yazıldı — `color-mix` kullanılmadı
  (WebView uyumluluğu ve mevcut proje deseni).
- **i18n (5 dil):** `turn.*`, `taskHeader.*`, `checkpoint.*`, `diffCard.*`
  (18 anahtar). `{count}` taşıyan anahtarlar proje kuralı gereği **çoğul nesne**
  (`one`/`other`) — parite testi bunu zorunlu kılıyor.
- Doğrulama: `npm test` (101 dosya / 961 test) · `npm run lint` ·
  `tsc --noEmit && vite build` · `npm run format:check` — hepsi temiz.

## 2026-12-01 — Yeni arayüz · Faz 2: kabuk (rail + grid + titlebar)

Amaç: `design/UI.html` prototipinin kabuk düzenini uygulamak — sol ikon rayı,
CSS grid yerleşim, prototip titlebar'ı. **Davranış korunur:** tüm kısayollar,
dock semantiği, sidebar yeniden adlandırma/arama/import-export aynen çalışır.

- **`components/Rail.tsx` (yeni):** 52px dikey gezinme. Sohbet / Görevler ·
  ayırıcı · Git / Bağlam / Geçmiş · boşluk · Kenar çubuğu / Ayarlar.
  - Dock öğeleri `useDockStore.toggleAt` kullanır (StatusBar rozetleriyle **tek
    kaynak**); aktif öğe `aria-pressed` + accent çizgi ile işaretlenir.
  - Çalışan ajan varken Görevler öğesinde nokta rozeti
    (`useAgentActivityStore`, aktif oturum anahtarıyla).
  - Kenar çubuğu düğmesi `sidebarCollapsed` tercihini çevirir (kalıcı).
  - İpuçları prototip tekniğiyle hover/focus'ta; `≤860px`'de gizli.
- **`App.tsx`:** `.body` → `.shell`; `Rail` ilk sütun olarak eklendi.
  `railTasksClick` yeni: görev paneline (`.tasks`), yoksa onay kartına kaydırır.
  `Titlebar`'a `onOpenSettings` + `onNewSession` geçildi.
- **`styles/shell.css`:**
  - `.shell` → `display: grid; grid-template-columns: var(--rail-w) auto
    minmax(0,1fr) auto`. Sidebar kendi genişliğini, dock satır içi genişliğini
    taşır; **dock kapalıyken bileşen `null` döndüğü için sütun kendiliğinden
    0'a iner** — ek "collapsed" sınıfı gerekmez.
  - Yeni `.rail*` blokları (düğme, aktif çizgi, ayırıcı, boşluk, nokta, ipucu).
  - Titlebar: `.titlebar-left` / `.titlebar-right` grupları, `.brand` +
    `.brand-mark` (logo yerine prototipin `m<` işareti), `.brand-name`
    (Macro**Code** iki tonlu), `.tb-sep`, `.titlebar-session`, `.icon-btn`
    eylemleri. Eski `.identity/.titlebar-logo/.app-name/.dot-sep` kaldırıldı.
  - `.workspace-chip` prototipin çerçevesiz "pill"ine çevrildi (hover'da zemin,
    `max-width: 260px`, taşma için `.workspace-chip-label`).
- **`components/Titlebar.tsx`:** yeni prop'lar `onOpenSettings`, `onNewSession`.
  Pencere denetimleri + marka + oturum adı + workspace tek sol grupta; menü ve
  eylem düğmeleri sağda. Workspace menüsü (son klasörler, snapshot, kaldır)
  **birebir korundu**.
- **`components/Sidebar.tsx`:** başlık prototipe çevrildi — tam genişlikte
  "Yeni görev" düğmesi (`side-new-task`) + arama. Alt şerit tek satır ikon
  düğmelerine indirildi (istatistik, geçmiş, temizle, dışa/içe aktar, ayarlar,
  daralt). Oturum satırı davranışı (F2/Enter/çift tık yeniden adlandırma,
  arşiv silme onayı) değişmedi.
- **`styles/dock.css`:** dock başlığı 40 → 42px, sekme tipografisi prototip
  (`--font-ui`, 550), aktif sekmede ikon accent, sekmeler yatay kaydırılabilir
  (taşma yerine `overflow-x: auto`).
- **i18n (5 dil):** `rail.ariaLabel`, `rail.chat`, `rail.tasks`, `rail.git`,
  `rail.context`, `rail.history`, `rail.settings`, `rail.sidebar`,
  `rail.collapseSidebar`, `rail.expandSidebar`.
- **Erişilebilirlik:** rail öğeleri `aria-label` + `aria-pressed`; ipuçları
  `aria-hidden` (etiket zaten var); vurgu yalnız renge bağlı değil (sol accent
  çizgi + ikon rengi).
- Doğrulama: `npm test` (100 dosya / 932 test) · `npm run lint` ·
  `tsc --noEmit && vite build` · `npm run format:check` — hepsi temiz.

## 2026-12-01 — Yeni arayüz · Faz 1: token katmanı

Amaç: `design/UI.html` prototipinin yüzey dilini **mevcut token
adlarını koruyarak** uygulamaya taşımak. Bu faz yalnızca token katmanıdır;
hiçbir bileşen DOM'u değişmedi, böylece geri dönüş tek dosyalık bir revert olur.

**Kararlar (kullanıcı onaylı):** tek yüzey (classic/agent ayrımı yok) ·
sohbet DOM'u korunur + sarmalayıcı katman · Browser paneli ve Agent Manager bu
turda kapsam dışı · hesap/avatar UI'ı yok · Sidebar davranışı korunur · komut
paleti mevcut haliyle kalır.

- **`styles/global.css` (`:root`):** yüzey rampası prototip paletine çekildi
  (`--bg-base #08090b`, `--bg-panel #0b0d11`, `--bg-raised #12151b`,
  `--bg-overlay #171b23`, `--bg-inset #0e1015`), yeni `--bg-rail #090a0d`.
  Kenarlar prototipin `--line-soft/--line/--line-strong` üçlüsüne indirgendi
  (`#141820 / #1b1f27 / #2b313d`). Metin rampası prototipten alındı
  (`#e9ecf2 / #98a1b2 / #737d8c`); **sapma:** prototipin `--dim #67707f`
  değeri koyu zeminde 3.98:1 kaldığı için AA eşiğini geçen `#737d8c`
  (4.8:1) kullanıldı. Dekoratif etiketler için ayrı `--text-faint #4a5260`.
- **Rol renkleri:** `--col-user #7aa2ff`, `--col-sys #b39cff`, `--col-tool
  #6fd6ff` prototipe hizalandı (`--col-ai/--col-err/--col-warn` zaten aynıydı).
- **Gölge/yarıçap/ölçü:** `--sh-2` / `--sh-3` prototipin derin katmanlı
  gölgeleri; `--r-xs..--r-lg` → 4/6/9/14px + yeni `--r-xl 18px`;
  `--h-titlebar 40→46px`, `--h-statusbar 24→26px`, `--sidebar-w 240→272px`,
  yeni `--rail-w 52px` ve `--dock-w 372px`.
- **Tipografi:** `--line-height` 1.65 → 1.55 (arayüz gövdesi; markdown kendi
  1.65'ini korur) + `--tracking-ui -0.005em` (prototip body letter-spacing).
- **Kaydırma çubuğu:** global `::-webkit-scrollbar` (10px, saydam iz, 3px
  saydam kenarlıkla incelmiş başparmak) `--scroll-thumb/--scroll-thumb-hover`
  token'larıyla eklendi.
- **Prototip alias'ları:** `--titlebar-h`, `--status-h`, `--side-w`, `--line`,
  `--line-soft`, `--line-strong`, `--text`, `--muted`, `--dim`, `--faint`,
  `--accent-soft`, `--blue/--violet/--amber/--red/--cyan`, `--ease` — hepsi
  yukarıdaki tek kaynaktan `var()` ile türetilir (ikinci renk tanımı yok).
- **`styles/high-contrast.css`:** `--bg-rail`, `--text-faint`,
  `--scroll-thumb(-hover)` override'ları eklendi. Alias'lar `var()` zinciriyle
  çalıştığı için ayrı tanım gerekmiyor.
- **`store/settings.ts`:** `SIDEBAR_DEFAULT 240 → 272` (token ile hizalı).
- **`store/dock.ts`:** `DOCK_DEFAULT_WIDTH 340 → 372` (token ile hizalı).
  Persist edilmiş kullanıcı genişlikleri korunur; yalnız ilk açılış varsayılanı
  değişir.
- **`.prettierignore`:** `design/` eklendi (tek dosyalık, elle biçimlendirilmiş
  referans prototip; koda dahil değil).
- Doğrulama: `npm test` (100 dosya / 932 test) · `npm run lint` ·
  `tsc --noEmit && vite build` · `npm run format:check` — hepsi temiz.

## 2026-11-30 — Oturum geçmişi modaldan sağ dock sekmesine taşındı

Amaç: bağlam ve Git panellerinin açılıp kapanma sistemiyle **aynı** davranış.
Oturum geçmişi artık sağ dock'un üçüncü sekmesi; modal katmanı kaldırıldı.

- **`store/dock.ts`:** `DockTab = 'git' | 'context' | 'history'`. Persist edilen
  şema aynı (`macrocode-dock`), eski kayıtlı `tab` değerleri bozulmadan okunur.
- **`components/dock/RightDock.tsx`:** `TABS` dizisi artık `{ id, labelKey, icon }`
  taşıyor; Git/Bağlam/Geçmiş sırası. İkon seçimi id karşılaştırmasından çıktı.
  `dock-content` içerik dalı üç sekme için de ayrı bileşenlere gidiyor.
- **`components/SessionHistoryPanel.tsx` (yeni):** modal gövdesi panele çevrildi.
  - `open`/`onClose` prop'ları ve odak tuzağı (`useFocusTrap`) kaldırıldı —
    panel modal değil, dock'un parçası.
  - **Geri yüklemede panel AÇIK kalır** (eskiden `onClose()` çağrılıyordu);
    toast korunur. Kalıcı silme onayı için `ConfirmDialog` yerinde duruyor.
  - Satır aksiyon butonlarından metin (`Geri Yükle`) kaldırıldı, yalnızca ikon
    + `aria-label` kaldı — 280px'lik dock'ta satır taşmasın.
  - Her mount'ta arama/filtre sıfır başlar (eski "kapandıktan sonra temizle"
    efekti gereksizleşti, silindi).
- **`App.tsx`:** `historyOpen` state'i ve `SessionHistoryModal` mount'u kaldırıldı.
  Kısayol kilidi (`settingsOpen || statsOpen || ...`) ve `searchEnabled` prop'u
  sadeleşti. `openHistory` → `useDockStore.getState().toggleAt('history')`
  (Sidebar butonu artık diğer panellerle aynı semantiği kullanıyor).
  StatusBar'a `onHistoryClick` geçildi.
- **`StatusBar.tsx`:** sağ tarafta **Geçmiş rozeti** (clock ikonu, `aria-pressed`,
  aktifken `.open` → accent). Bağlam/Git rozetleriyle aynı desen.
- **i18n (5 dil):** `dock.tab.history` + `status.historyTitle`. Anahtar paritesi
  `i18n.test.ts` ile zorunlu — tr/en/de/fr/es hepsi eklendi.
- **CSS:** `session-history.css` panel odaklı yeniden yazıldı
  (`.sh-panel` / `.sh-toolbar` / `.sh-scroll`, dar genişlikte satır sarma;
  `.history-modal` ve `.history-list` kaldırıldı). `context.css`'e
  `.sb-history` rozet stili eklendi.
- **Silinen dosya:** `components/SessionHistoryModal.tsx`.
- Doğrulama: `tsc --noEmit` · `eslint` · `prettier --check` · `npm test`
  (100 dosya / 932 test) temiz.

## 2026-11-30 — Karşılama ekranında sürüm numarası

- **`Welcome.tsx`:** `MacroCode` başlığının altına soluk bir sürüm satırı
  (`v{APP_VERSION}`) eklendi. Sürüm `lib/appInfo.ts`'ten import ediliyor —
  `package.json` tek kaynak, About sekmesiyle aynı değer, sabit yazılmıyor.
  Çevrilebilir metin olmadığı için yeni i18n anahtarı eklenmedi.
- **CSS:** `message.css` → `.welcome-version` bloğu (`.welcome h1` hemen
  ardında). `--text-tertiary` token'ı kullanılıyor: başlığın bir tık soluğu,
  WCAG kontrastı token'da garantili ve `high-contrast.css` Override'ı otomatik
  gelir (`opacity` kullanılmadı).
- Doğrulama: `tsc --noEmit`, `eslint`, `prettier --check`, `npm test` temiz.

## 2026-11-30 — v1.2.5 sürüm hazırlığı

- Sürüm `1.2.4` → `1.2.5`: `package.json`, `package-lock.json`,
  `src-tauri/Cargo.toml`, `Cargo.lock`, `src-tauri/tauri.conf.json`.
- Yayın notları `docs/releases/v1.2.5.md`, `CHANGELOG.md` girdisi eklendi.
  Güvenlik denetim raporu ve agent modu inceleme notu repoya alınmadı.
- Doğrulama: `npm test` 932/932 (100 dosya), `cargo test --all-features`
  156/156, `tsc`, `lint`, `format:check`, `build`, `cargo fmt --check`,
  `cargo clippy --lib -- -D warnings`, `check:secrets` temiz.

## 2026-11-30 — Ağ dayanıklılığı 2. tur (timeout'lar 300 sn, MCP boşta/toplam)

- **Timeout tablosu güncellendi:** Rust SSE proxy'leri (`proxy.rs`, `stream.rs`)
  toplam istek timeout'u kullanmıyor; `connect_timeout` 10 sn, `read_timeout`
  **300 sn** (header/chunk-arası). MCP istekleri `settings.mcpTimeoutMs`
  (varsayılan 120 sn, 5–600 sn) + 10 dk mutlak toplam sınır; progress
  bildirimleri boşta sayacını sıfırlıyor (stdio + HTTP SSE). Rust `mcp_read`
  üst sınırı 600 sn.
- **Ortak hata zinciri:** `commands/net_error.rs` eklendi; `error_chain()`
  `proxy.rs` ve `stream.rs` tarafından paylaşılıyor. Artık Anthropic yolunda
  da `/log` "error decoding response body" yerine alt nedeni (`→ operation
  timed out` vb.) gösteriyor. Test: `net_error.rs` (zincir + kırpma).
- **WebView SSE watchdog:** `common.ts::feedSSELines` yeni 4. argüman
  `idleTimeoutMs` (varsayılan `SSE_IDLE_TIMEOUT_MS` = 300 sn) aldı. Bayt
  gelmeyen akış `reader.cancel()` + `NetworkStreamError('mid-stream')` ile
  kesiliyor; toplam süre sınırı yok. Bu, CSP listesindeki OpenAI/Gemini/
  DeepSeek/xAI/OpenRouter akışlarındaki belirsiz WebView timeout'una karşı
  uygulama düzeyinde güvence sağlar. Test: `common.test.ts` (idle kesme,
  veri akarken sayaç sıfırlanır).
- **Retry metin kirliliği düzeltmesi:** `streamWithRetryText()` (`common.ts`)
  her denemeye ayrı tampon kullanıyor; `summarize.ts` ve `git/ai.ts` artık
  başarısız denemenin kısmi metnini sonraki denemeye taşımıyor. Test:
  `common.test.ts` (rollback'li retry, tüm denemeler başarısız).
- **Doğrulama:** aşağıdaki tam test/lint/build çıktısı.

## 2026-11-30 — `proxy_fetch` SSE timeout düzeltmesi + proxy hata sınıflandırması

- **Sorun:** EVREN (`evren/auto`) ile agent çalışırken rastgele "yanıt akarken
  bağlantı koptu · yeniden bağlanılamadı" hatası. `/log`:
  `agent.run.error {"provider":"evren","phase":"mid-stream","error":"ag hatasi:
  error decoding response body"}`. Kök neden: `commands/proxy.rs` paylaşımlı
  reqwest istemcisinde **toplam 120 sn `.timeout()`** vardı; 2 dakikayı aşan SSE
  cevapları gövde okunurken kesiliyordu. `bytes_stream()` her gövde hatasını
  `Kind::Decode` ile sardığı için gerçek neden (`operation timed out`) görünen
  "error decoding response body" metninde kayboluyordu. `stream.rs` zaten toplam
  timeout kullanmıyordu; proxy bu kuralla tutarsızdı.
- **Rust (`proxy.rs`):** toplam `.timeout(120s)` kaldırıldı → `connect_timeout(10s)`
  + `read_timeout(120s)` (iki chunk arası sessizlik) kondu. Yanıt öncesi hata
  `ag hatasi:`, gövde ortası hata artık `akış hatası:` olarak etiketleniyor ve
  her ikisi de `error_chain()` ile `source()` zincirini taşıyor. Doküman/regresyon
  testleri eklendi (`hata_zinciri_alt_nedenleri_birlestirir`,
  `sse_icin_toplam_timeout_yok`).
- **TS (`rustFetch.ts`):** `{k:'error'}` proxy olayı artık işleniyor (eskiden
  `else` dalına düşüp kuyruğa `undefined` metin yazıyordu); meta sonrası tüm
  proxy hataları `NetworkStreamError('mid-stream')`, meta öncesi
  `before-response` olarak sınıflanıyor. `agent.ts` log kaydına `elapsedMs` ve
  `cause` eklendi (uygulama kaynaklı kesmeleri ağdan ayırmak için).
- Test: `rustFetchErrors.test.ts` (meta sonrası `k:error`, `akış hatası:` invoke
  reddi, meta öncesi hatalar).
- **Doğrulama:** aşağıdaki tam test/lint/build çıktısı.

## 2026-11-29 — v1.2.4 sürüm hazırlığı

- Sürüm `1.2.1` → `1.2.4` (1.2.2/1.2.3 atlandı): `package.json`,
  `package-lock.json`, `src-tauri/Cargo.toml`, `Cargo.lock`,
  `src-tauri/tauri.conf.json`.
- Yayın notları `docs/releases/v1.2.4.md`, `CHANGELOG.md` girdisi eklendi.
  Güvenlik denetim raporu ve agent modu inceleme notu repoya alınmadı.
- Doğrulama: `npm test` 917/917 (98 dosya), `cargo test --all-features`
  153/153, `tsc`, `lint`, `format:check`, `build`, `cargo fmt --check`,
  `cargo clippy --lib -- -D warnings`, `check:secrets` temiz.

## 2026-11-29 — Akış ortası ağ hatasında güvenli retry

- **Sorun:** Agent çalışırken "ağ hatası: sunucuya ulaşılamıyor · internet
  bağlantını kontrol et" rastgele çıkıyordu. Kök neden: `withRetry` çağrılarındaki
  `shouldRetry: () => !moved` — SSE'den ilk text/reasoning/thinking/toolCalls
  geldikten sonra bağlantı koparsa hiç yeniden deneme yapılmıyordu. Ayrıca tüm
  ağ hataları aynı mesaja düşüyordu (internet suçlanıyordu).
- **Sınıflandırma:** `NetworkStreamError extends TypeError` (`phase:
  before-response | mid-stream`, `causeMessage`) eklendi; `feedSSELines`
  `reader.read()` hatalarını `mid-stream` olarak etiketliyor. `formatProviderError`
  iki faz için ayrı i18n mesajı veriyor (5 dil: `errors.networkStream`).
  Rust proxy `ag hatasi:` (yanıt öncesi) / `akış hatası:` (SSE ortası) ayrımı
  yapıyor; `rustStream.ts` bunu `phase`'e çeviriyor.
- **Güvenli retry:** `agent.ts::streamOneTurn` her deneme başında yerel birikimi
  kaydediyor; ağ hatasında rollback + yeniden deneme. `useAgent.ts::handler`
  `snapshot()`/`rollback()` ile `batcher.cancel()`, `pendingToolLines`,
  `streamBuf`, usage kuyruğu ve store mesajını geri alıyor (yeni store aksiyonu
  `restoreMessageSnapshot`). `ProviderError` (429/5xx) davranışı değişmedi.
  Sohbet akışı (`useStream.ts`) aynı sözleşmeyi kullanıyor. Tüm denemeler
  başarısız olursa son kısmi çıktı korunuyor.
- **Dayanıklılık:** `stream.rs` paylaşımlı reqwest client'ına 10 sn connect
  timeout; ilk `.send()` ağ hatasında 250 ms sonra tek retry (byte akmadığı için
  güvenli). `logWarn('agent.stream.network', …)` `/log` ile görülebilir.
- Testler: `common` (faz sınıflandırma + mesaj), `rustStreamNetwork` (Rust hata
  fazları), `agent` (rollback'li retry, 3 deneme sonrası hata, ProviderError
  retry etmez), `session` (`restoreMessageSnapshot`), i18n paritesi.
  Doğrulama: `npm test` 917/917 (98 dosya), `npx tsc --noEmit` temiz,
  `cargo test --lib` 153/153, `cargo fmt --check` + `cargo clippy --lib -- -D warnings` temiz,
  `npm run build` başarılı.

## 2026-11-29 — v1.2.1 sürüm hazırlığı

- Sürüm `1.2.0` → `1.2.1`: `package.json`, `package-lock.json`,
  `src-tauri/Cargo.toml`, `Cargo.lock`, `src-tauri/tauri.conf.json`.
- Yayın notları `docs/releases/v1.2.1.md` hazırlandı; etiket push edilip
  GitHub Release 13 paket + `latest.json` + `SHA256SUMS` ile yayınlandı.
- `CHANGELOG.md` ve bu kayıt, yayın sonrası doküman tamamlaması olarak eklendi.
  Güvenlik denetim raporu ve agent modu inceleme notu repoya alınmadı.
- Doğrulama: `npm test` 905/905 (97 dosya), `cargo test --lib` 153/153,
  `tsc`, `cargo fmt --check`, `cargo clippy --lib -D warnings` temiz;
  release workflow (Linux/Windows/macOS) başarılı.

## 2026-11-29 — Plan/Ask modu akıcılığı: salt-okunur exec, mod kısayolu, paralel okuma

- **Shift+Tab mod döngüsü:** `agentModes.cycleAgentMode` saf fonksiyonu ile sıra
  `ask → plan → build` (Alt+Shift+Tab geriye). `App.tsx` global keydown; modallar,
  `ConfirmDialog`, IME ve `Ctrl/Meta+Shift+Tab` (oturum gezinmesi) pasif;
  streaming/bekleyen onay varken `commands.modeLocked`/`modeUnavailable` toast.
  `ModeSelector` açılır menüsünde `mode.cycleHint` (5 dil).
- **`exec_readonly` aracı** (CORE_TOOLS → ToolName): `plan`/`ask` araç setinde
  `exec` yerine sunulur. `allowlist.json` yeni `_readOnly` bölümü tek kaynak:
  git status/log/diff/show/rev-parse/ls-files, ls/pwd/echo/cat/head/tail/wc/
  which/find/rg, npm ls/--version, node/cargo --version → **onaysız**; diğer
  allowlist komutları (npm test/run build, git add, mkdir…) → **kullanıcı
  onayı**; allowlist dışı → red. `--output`, `--no-index`, `--ext-diff`,
  `--textconv`, `-delete`, `-fprint*`, `-exec*`, `--pre*` onayla da geçmez.
  Rust `exec.rs` `read_only` bayrağıyla aynı tabloyu spawn öncesi doğrular
  (çift savunma). Approval kartı, tool kartı, iptal düğmesi ve preview helper
  exec_readonly için de `exec` gibi çalışır.
- **Gecikme:** aynı turdaki bağımsız `read_file`/`list_dir`/`grep`/`glob`
  çağrıları `Promise.all` ile paralel, sonuçlar `tool_use` sırasında yazılır
  (`tool_use ↔ tool_result` eşleşmesi korunur). `plan`/`ask` prompt'ları okumaları
  tek turda toplama ve tekrar okumama talimatı aldı. `agent.run.*` loglarına
  `mode`, tur sayısı ve süre eklendi.
- Testler: `agentModes` (+cycle, +araçsız prompt), `policy` (+9), `toolspec`,
  `approvalDetail`, `agent`, `i18n`, Rust `salt_okunur_kapi_*`. Doğrulama:
  `npm test` 905/905 (97 dosya), `npx tsc --noEmit` temiz,
  `cargo test --lib` 153/153, `cargo fmt --check` + `cargo clippy --lib -D warnings` temiz.

---

## 2026-11-28 — v1.2.0 sürüm hazırlığı

- Sürüm `1.1.0` → `1.2.0`: `package.json`, `package-lock.json`,
  `src-tauri/Cargo.toml`, `Cargo.lock`, `src-tauri/tauri.conf.json`.
- Yayın notları `docs/releases/v1.2.0.md`, `CHANGELOG.md` girdisi eklendi.
  Güvenlik denetim raporu ve agent modu inceleme notu repoya alınmadı.
- Doğrulama: `npm test` 892/892 (96 dosya), `cargo test --all-features`
  152/152, `tsc`, `lint`, `format:check`, `build`, `cargo fmt --check`,
  `cargo clippy --lib -- -D warnings`, `check:secrets` temiz.

## 2026-11-28 — Agent modu incelemesi bölüm 7–9 (mod tek kaynağı ve komut taşıma)

- **Bölüm 7 — `/mode` artık komut katmanında.** `/mode`, `/build`, `/plan`,
  `/ask` `App.tsx`'teki inline bloktan çıkarılıp `handleSlashCommand`'a taşındı.
  `CommandContext`'e `agentMode()`, `setAgentMode(mode)`, `pendingApprovals()`
  eklendi (App store'dan enjekte ediyor — komut katmanı saf kalıyor). Yeni saf
  yardımcılar: `parseAgentModeCommand` (show/set/invalid), `agentModeLabel`.
  Bekleyen onay kapısı (`canChangeAgentMode`) komut yolunda da geçerli;
  bağlam desteklemiyorsa `commands.modeUnavailable` (5 dil) hatası döner.
- **Bölüm 8 — taze mod okuması.** `useAgent`'a `readAgentModeForSession()`
  eklendi; gönderim akışı `session.agentMode` kopyası yerine store'un o anki
  halini okuyor. `restorePendingRuns` de `normalizeAgentMode(..., 'plan')`
  üzerinden geçiyor.
- **Bölüm 9 — mod doğrulama.** `agentModes.ts`: `AGENT_MODES`,
  `isValidAgentMode`, `normalizeAgentMode(value, fallback)`.
  - SQLite: `db.parseSession` export edildi; alan varsa normalize edilir,
    tanınmayan mod **güvenli tarafa (`plan`)** çekilir (eskiden sessizce build
    davranışına düşüp tam araç setini açıyordu).
  - localStorage: `session` store persist `merge` kancası aynı normalizasyonu
    uyguluyor.
  - JSON import: `commands.normalizeSession` elle yazılmış kontrolü bıraktı.
- Testler: `agentModes` +3, `commands` +7, `db` +5, `useAgent` +2.
- Doğrulama: `npx tsc --noEmit` temiz, `npm run lint` temiz, `npm run build`
  temiz, `npm test` **892/892** (96 dosya).
- Belge: `docs/agentmoddebug.md` bölüm 7–9 "uygulandı", öncelik listesi 9/9
  kapandı; `ARCHITECTURE.md` komut/mod satırları güncellendi.

## 2026-11-28 — Agent modu incelemesi bölüm 6: araç listelerinde tek kaynak

- `engine/agentModes.ts`: salt-okunur araç listesi ikiye ayrıldı —
  `READ_ONLY_TOOL_NAMES` (`read_file`, `list_dir`, `grep`, `glob`) ve
  `PLANNING_TOOL_NAMES` (`plan`, `todo`). Türetilmiş izinli listeler
  `PLAN_ALLOWED_TOOL_NAMES`, `ASK_ALLOWED_TOOL_NAMES`; ask modundaki elle
  yazılmış `askAllowed` dizisi kaldırıldı → yeni salt-okunur araç tek yerden
  iki moda da yayılıyor.
- `getDisallowedToolsForMode` yasak listesini `Set` ile üretiyor: ask dalındaki
  `subagent` tekrarı kaldırıldı, `mcp:*` jokeri tek yerden ekleniyor, build
  erken dönüşle boş liste.
- Testler (`agentModes.test.ts`, +6 test): türetme, tekrar yokluğu, izinli∧yasak
  çakışmazlığı, çekirdek araçların plan/ask için tam kapsanması.
- Doğrulama: `npx tsc --noEmit` temiz, `eslint .` temiz, ilgili 3 dosya
  22/22, tam paket 875/875 (96 dosya).
- Belge: `docs/agentmoddebug.md` bölüm 6 "uygulandı" olarak işaretlendi,
  öncelik listesine 6. madde eklendi.

## 2026-11-27 — v1.1.0 sürüm hazırlığı

- Sürüm `1.0.1` → `1.1.0`: `package.json`, `package-lock.json`,
  `src-tauri/Cargo.toml`, `Cargo.lock`, `src-tauri/tauri.conf.json`.
- Yayın notları `docs/releases/v1.1.0.md`; `CHANGELOG.md`'ye 1.1.0 ve eksik
  1.0.1 girdileri eklendi. Güvenlik denetim raporu repoya alınmadı.
- Doğrulama: `npm test` 852/852 (96 dosya), `cargo test --all-features`
  152/152, `tsc`, `lint`, `format:check`, `build`, `cargo fmt --check`,
  `cargo clippy --lib -- -D warnings`, `check:secrets` temiz.

## 2026-11-26 — Akış performansı, git güvenliği ve terminal ölçümü

- Akış deltaları 40 ms'lik pencerelerde birleştiriliyor; kuyruk kalan metin
  kullanım/ temizlik yazımlarından önce boşaltılıyor. localStorage oturum
  serialize işlemi erteleniyor (SQLite asıl depo).
- `timeline` iskelet/merge ayrımı, `timelineModel` ve `sessionSummaries`
  önbellekleri; App/Sidebar/StatusBar dar store alanlarına abone oluyor,
  callback'ler memoize ediliyor. Terminal kaydırma rAF'a birleştirildi.
- `/perf` raporuna `terminal:` satırı eklendi; 120+ satırlık görünümlerde
  isteğe bağlı `content-visibility` deneyi (`macrocode-cv=0` ile kapatılır).
- Rust: engelleme yapan dosya işleri `spawn_blocking`'e alındı, exec capture
  akışı başına 1 MiB ile sınırlandı (boru boşaltılmaya devam eder), proxy ve
  Anthropic HTTP istemcileri yeniden kullanılıyor, 12 sağlayıcı anahtarı
  paralel okunuyor, eski anahtar taşıması arka planda çalışıyor. Release
  profiline thin LTO + symbol stripping eklendi.
- B4: remote adı doğrulaması, `.git/HEAD` branch kontrolü ve açık refspec
  (`HEAD:refs/heads/<branch>`) ile `git push` option injection kapatıldı;
  `git switch --` eklendi. Rust 152 test, frontend 852 test geçti.

## 2026-11-25 — Güvenlik sertleştirmesi ve akış performansı

- B1: `apply_patch`/`undo_patch` geçici dosya yollarında symlink takibi
  kaldırıldı; B2: exec dosya argümanları canonicalize edilip jail kontrolüne
  sokuldu, `eslint`/`tsc` de kapsama alındı; B3: IPv6 gömülü IPv4 ve ULA/
  site-local/multicast aralıkları SSRF korumasına eklendi; B6: snapshot
  manifest `id`/`files` doğrulaması.
- Paralel oturumlarda akış ve iptal artık oturum bazlı; başka bir konuşma
  akarken "yazıyor" imleci ve durdurma yanlış oturumu etkilemiyor.

## 2026-11-25 — Oturum geçmişi ve geri yükleme

- Sidebar altına **Oturum geçmişi** butonu eklendi; yeni
  `SessionHistoryModal` tüm oturumları (aktif + arşiv) aranabilir/filtrelenebilir
  listeyle gösterir.
- "Geri yükle" aktif oturumu açar, arşivdeki oturumu geri getirip aktif yapar.
- Sidebar silme işlemi **arşive taşıma**ya dönüştü: `Session.deletedAt` alanı
  store, SQLite yedeği ve JSON yedek roundtrip'inde korunur. Arşiv satırlarından
  `purgeSession` ile kalıcı silme (onaylı) yapılabilir.
- Arşiv oturumları sidebar sayacında/aramasında/F2 ve Ctrl+Tab gezinmesinde
  yer almaz; aktif oturum arşivlenirse ilk aktif oturuma geçilir. Yeni yedekler
  aktif oturum yapılmaz.
- 5 dilde yeni çeviri anahtarları, `session-history.css` stilleri.

### Doğrulama

- `npm test`: 821/821 (91 dosya) — arşivleme/geri yükleme/kalıcı silme ve
  `deletedAt` yedek roundtrip testleri eklendi.
- `npm run build`, `npm run lint`, `npm run format:check` temiz.

## 2026-11-22 — v1.0.0 sürüm hazırlığı

- Sürüm `1.0.0`: `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`,
  `src-tauri/tauri.conf.json` (+ `Cargo.lock`).
- **Yedek adlandırması:** `apply_patch` yedekleri artık `sanitize_backup_name`
  ile `[id]_[ad].bak` biçiminde yazılır. Boşluk/unicode içeren dosya adları
  `apply_patch`'i kırmıyor; `.test.ts` gibi kaynak uzantıları taşınmadığı için
  kullanıcı projelerindeki test/lint araçları yedeği toplamıyor.
- **Araç ignore'ları:** `.macrocode/` `.gitignore`, ESLint, Prettier ve Vitest
  hariç tutma listelerine eklendi.
- **Paketleme:** eksik `scripts/build-linux.sh` eklendi (`deb/rpm/appimage`,
  `--bundles`, `--skip-install`, sistem bağımlılığı kontrolü). `release.sh`
  `--dry-run` kazandı; dokümanlarıyla (commit/tag/push yapmadığı) hizalandı.
- **Release notları:** `docs/releases/v1.0.0.md` + `CHANGELOG.md` eklendi.
  `release.yml` notları artık `bundles/releasenote.md` yerine bu izlenen
  dosyadan okuyor; release job'una `actions/checkout` eklendi. macOS job'u
  README/RELEASE_GUIDE ile hizalandı.
- **CI/format:** `cargo fmt`, `cargo clippy -D warnings` ve Prettier ihlalleri
  giderildi (`snapshots.rs` sıralama, `fs.rs`/`proxy_probe.rs` biçim,
  `agent.ts`/`shell.stream.test.ts`).
- **Dokümantasyon:** eksik `CONTRIBUTING.md` (EN) eklendi, Türkçe README
  `CONTRIBUTINGtr.md`'ye yönlendirildi; `RELEASE_GUIDE.md` ve
  `docs/PACKAGING.md` güncel akışa göre düzeltildi.
- Yeni Rust testleri: güvenli yedek adı + boşluk/unicode dosya adıyla
  `apply_patch`/`undo_patch` round-trip.

### Doğrulama

- `npm test`: 811/811 (91 dosya) — `.macrocode` artık taranmıyor.
- `cargo test --lib`: 131/131.
- `npm run build`, `npm run lint`, `npm run format:check` temiz.
- `cargo fmt --check`, `cargo clippy --lib -- -D warnings` temiz.

## 2026-11-22 — v1.0.0: API anahtarları OS anahtar zincirinde (K2 kapandı)

- `keyring` crate'i platforma özgü özelliklerle eklendi: Windows Credential
  Manager, macOS Keychain, Linux Secret Service (`sync-secret-service`).
- `keystore.rs` yeniden yazıldı: zincir birincil depo, `keys.json` yalnızca zincir
  erişilemediğinde `0600` izinli geri dönüşüm. Servis `com.macrocode.app`,
  hesap `api-key:<provider>`.
- Açılışta (`setup`) tek seferlik göç: mevcut düz metin kayıtlar zincire yazılır,
  dosyadan çıkarılır ve boşsa fiziksel olarak silinir. Başarısız kayıtlar
  korunur, sonraki açılışta yeniden denenir; veri kaybı yok.
- `get_api_key` zincir → dosya sırasıyla okur, zincir erişilebilir ama kayıt
  dosyadaysa kaydı taşır. `set_api_key` önce zincire yazar, başarılıysa düz metin
  kopyayı siler. `key_status` / `key_hint` birleşik kaynaktan çalışır.
- Zincir çağrıları `spawn_blocking` ile Tauri async runtime'ını bloklamaz.
- Saf `migrate_legacy_entries` + `FakeKeychain` ile 4 yeni Rust testi (başarılı
  göç, hata durumunda kopyanın korunması, geçersiz/boş kayıtlar, maskeli ipucu).
- IPC sözleşmesi değişmedi; 5 dildeki depolama bilgi metinleri keychain'i
  yansıtacak şekilde güncellendi (geri dönüşüm dosyası açıkça belirtildi).
- CI/release/build-linux: `libdbus-1-dev` / `dbus-devel` bağımlılığı eklendi;
  deb/rpm çalışma zamanı bağımlılıklarına `libdbus-1-3` / `dbus-libs` girdi.
- **Dokümantasyon:** `SECURITY.md`, `docs/releases/v1.0.0.md`, `CHANGELOG.md`,
  `docs/ARCHITECTURE.md`, `docs/PACKAGING.md` güncellendi. Düz metin riski artık
  yalnızca "zincir yoksa" durumunda geçerli ve açıkça belgelenmiş durumda.

### Doğrulama

- `cargo test --lib`: 135/135 (4 yeni keystore testi).
- `cargo clippy --lib -- -D warnings`, `cargo fmt --check` temiz.

## 2026-11-22 — Yayın öncesi sıfırlama ve secret taraması

- Kullanıcı onayıyla **yedeksiz kalıcı sıfırlama** yapıldı: yerel uygulama
  verisi (`~/.local/share/com.macrocode.app`, `~/.config/com.macrocode.app`,
  `~/.local/share/dev.macrocode.desktop`) ve MacroCode istem geçmişi
  (`~/.local/state/macrocode/prompt-history.jsonl`) silindi. Cihazdaki
  `keys.json` (openrouter/nvidia/evren/ollamaUrl) geri alınamaz şekilde kalktı.
- OS keychain'inde `com.macrocode.app` servisi için kayıt bulunamadı
  (`secret-tool search --all` boş); ek temizlik gerekmedi.
- Denetim: repo, 3 commit'lik geçmiş, `dist/`, `.macrocode/`, localStorage ve
  `sessions.db` tarandı — gerçek anahtar değeri yok; yalnızca test/placeholder
  desenleri ve kesik `sk-ant-te` benzeri artefaktlar mevcut.
- **Yeni koruma:** `scripts/check-secrets.sh` eklendi (izlenen dosyalarda gerçek
  anahtar desenleri, özel anahtar blokları ve yasaklı dosya adları; değerleri
  yazdırmaz, test placeholder'larını allowlist'e alır). `npm run check:secrets`
  script'i ve CI `check` işine adım eklendi.
- `.gitignore`: `keys.json`, `.env`, `.env.*` (ve `.env.example` istisnası).
- `CONTRIBUTING.md` ve `SECURITY.md` yeni kontrolü anlatacak şekilde güncellendi.

### Doğrulama

- `bash scripts/check-secrets.sh` temiz; sentetik uzun `sk-ant-…` ile pozitif
  test `exit 1` verdi (redaksiyon doğrulandı).
- Tüm mevcut kontroller (JS + Rust) yeşil.


## 2026-11-20 — Tauri IPC argüman adları (ağ hatası düzeltmesi)

> Belirti: NVIDIA ve EVREN anahtar testi "ağ hatası" veriyordu.
> Gerçek neden: `proxy_fetch` çağrısında `on_data` gönderiliyordu; Tauri v2
> Rust komut argümanlarını JS'e **camelCase** sunar (`onData`). Hata:
> `invalid args 'onData' for command 'proxy_fetch': missing required key onData`.

- `rustFetch.ts`: `on_data` → `onData`.
- `rustStream.ts`: `api_key` → `apiKey`, `output_config` → `outputConfig`,
  `top_p` → `topP`, `max_tokens` → `maxTokens`, `on_chunk` → `onChunk`.
- `mcp/transports/stdio.ts`: `timeout_ms` → `timeoutMs`.
- `validate.ts` / `SettingsModal/index.tsx`: ağ hatasında gerçek neden mesajı
  artık formda gösteriliyor.
- Regresyon testi: camelCase IPC anahtarları (`rustFetch.test.ts`).

### Doğrulama

- `npx tsc --noEmit` temiz; `npm test`: **739/739** geçti.

---

## 2026-11-20 — NVIDIA canlı modellerinde araççağırma

> Belirti: `nvidia/minimaxai/minimax-m3.1-flash` ajan modunda "tools destekli
> modele geç" uyarısı veriyordu. Canlı keşifte çekirdek eşleşmesi olmayan
> modellere `tools: false` varsayılanı atanıyordu.

- `liveCatalog.ts`: NVIDIA için bilinmeyen canlı modellerde `tools` varsayılanı
  açıldı; diğer sağlayıcılar temkinli varsayımı korur. `MODELS.md` güncellendi.

### Doğrulama

- `npx tsc --noEmit` temiz; `npm test`: **740/740** geçti.

---

## 2026-11-20 — NVIDIA ve EVREN LLM sağlayıcıları

> Kullanıcı talebi: uygulamaya NVIDIA (NIM) ve EVREN (SAYZEK) sağlayıcılarını ekleme.

### A. Frontend / registry

- Yeni `lib/providers/nvidia.ts` (OpenAI uyumlu, `https://integrate.api.nvidia.com/v1`):
  çekirdek model yok, modeller yalnızca canlı `/v1/models` keşfinden gelir.
- Yeni `lib/providers/evren.ts` (OpenAI uyumlu, `https://evren-llmapi.ssyz.org.tr/v1`):
  API'den alınan limitlerle 8 çekirdek model, `evren/` önekli kimlikler.
- `openaiCompatible.ts` → `mapModel` seçeneği; EVREN'de istek gövdesinde önek sıyrılır.
- `discovery.ts` → `fetchEvrenModels`: `task` filtresi, `default_max_output_tokens`
  desteği ve canlı kimliklerin `evren/` öneklenmesi.
- `types/index.ts`, `providers/index.ts`, `catalog.ts`, `validate.ts`, `settings.ts`,
  `modelList.ts`, `ProvidersTab.tsx`, `ModelsTab.tsx`: tip/registry/ayar/UI kayıtları.
- Testler: registry sayısı 10 → 12 (NVIDIA canlı-keşif istisnası), `mapModel` ve
  EVREN keşfi için yeni testler; sabit `ApiKeys` fixture'ları güncellendi.

### B. Rust backend

- `commands/keystore.rs`: `VALID_PROVIDERS` 10 → 12, `KeyStatus`, `key_status()`,
  `has_any_key()`, hata mesajı ve birim testleri.

### C. Dokümantasyon

- 5 dilde README, `ARCHITECTURE.md`, `MODELS.md` (uç tablosu + yeni sağlayıcı
  bölümleri) ve bu kayıt güncellendi. CSP değişmedi — yeni hostlar mevcut
  Rust `proxy_fetch` üzerinden geçiyor.

### D. Doğrulama

- `npx tsc --noEmit`: temiz. `npm test`: 733/733 geçti.
- `cargo test --lib keystore`: 3/3 geçti.

---

## 2026-11-20 — Proje anlık görüntüleri (snapshot)

> Kullanıcı talebi: agent modunda tüm projenin anlık görüntüsünü alıp geri yükleme.

### A. Rust backend (`src-tauri/src/commands/snapshots.rs`)

- Yeni modül: `create_snapshot`, `list_snapshots`, `restore_snapshot`,
  `delete_snapshot`. `mod.rs` / `lib.rs` invoke handler kaydı.
- Depolama `.macrocode/snapshots/<id>/` + `manifest.json`; jail, symlink reddi,
  `blocks.json` filtresi, 1 MB/dosya · 50 MB · 5000 dosya limiti.
- Geri yükleme öncesi otomatik güvenlik snapshot'ı (`before-restore-<id>`);
  atomik yazma + snapshot sonrası eklenen dosyaların silinmesi. `excluded`
  listesi kopyalanamayan dosyaları restore'da korur.
- `fs.rs`: `jailed_macrocode_subdir` → `pub(crate)` (paylaşım için).

### B. Frontend

- `lib/engine/tools/snapshot.ts` invoke köprüsü + saf yardımcılar;
  `agent.ts` re-export; `create_snapshot` agent aracı (build-only).
- Slash komutları: `/snapshot [etiket]`, `/snapshots`, `/restore <id>`,
  `/snapshot-del <id>` (App.tsx handler'ları + ConfirmDialog onayı).
- Titlebar workspace menüsü → `SnapshotsModal` paneli (oluştur / geri yükle / sil).
- 5 dilde i18n anahtarları + `styles/settings.css` panel stilleri.

### C. Doğrulama

- `cargo test --lib snapshots`: 4/4 geçti.
- `npm test`: 730/730 geçti. `npx tsc --noEmit`: temiz.
- `cargo fmt --check` + `prettier --check` + `eslint`: hata yok.

---

## 2026-11-05 — Git entegrasyonu: panel + `/git` + AI commit mesajı

> Kullanıcı talebi: masaüstü uygulamaya kapsamlı Git entegrasyonu. Mevcut
> güvenlik modeli (workspace jail, yol/ref doğrulaması, shell yok, onay)
> korunarak Git CLI köprüsü eklendi.

### A. Rust backend (`src-tauri/src/commands/git.rs`)

- `git` CLI, shell olmadan; `GIT_TERMINAL_PROMPT=0`, `SSH_ASKPASS_REQUIRE=never`,
  `GIT_PAGER=cat`, `LC_ALL=C`, `GIT_CEILING_DIRECTORIES`, okumalarda
  `GIT_OPTIONAL_LOCKS=0`; 15/90 sn timeout + 4 MB çıktı tavanı.
- Repo kökü workspace köküne eşit değilse mutasyon yok
  (`E_REPO_OUTSIDE_WORKSPACE`); bare repo reddi.
- `git status --porcelain=v2 --branch -z` için katı parser (ordinary, rename
  origPath, conflict, untracked, detached, initial).
- Yol doğrulaması (`--` sonrası; mutlak/`..`/`-`/`:`/`.git`/secret yasak),
  branch (`check-ref-format --branch`), mesaj (stdin `commit -F -`), SHA.
- Komutlar: detect/status/diff/log/show/branches/remotes/stage/unstage/discard/
  commit/switch/fetch/pull/push/init. `pull --ff-only`; eski git'te `switch`
  → `checkout` fallback.

### B. Frontend

- `src/lib/git/`: `types`, `api`, `errors`, `diff` (unified parser), `policy`
  (yol/branch/mesaj + AI secret filtresi), `commitMessage`, `ai`, `commands`.
- `store/git.ts`: yalnızca panel tercihleri persist; nesil sayacıyla eski
  yanıtlar ezilmez; 6 sn yoklama.
- UI: sağ dock `GitPanel` (değişiklikler/geçmiş/branch'ler, diff görüntüleyici,
  commit kutusu, AI öneri onayı), durum çubuğu branch/kirli rozeti.
- `/git` slash komutları `handleSend`'de generic komutlardan önce çalışır;
  stage/unstage onaysız, diğer mutasyonlar `ConfirmDialog` onaylı.
- Bloklu/secret dosyalar listede eylemsiz gösterilir; stage-all/discard-all
  bunları atlar. Klasör pathspec'i `git ls-files` ile genişletilip içindeki
  secret dosyalar reddedilir.
- 5 dilde (TR/EN/DE/FR/ES) yeni anahtarlar.

### C. Testler ve doğrulama

- Rust: `commands::git::tests::*` (parser + doğrulayıcılar + işlem hatası eşleme).
- TS: `src/lib/git/{diff,policy,commitMessage,commands}.test.ts`.
- `npm test` (635 → 676), `npx tsc --noEmit`, `cargo test` (92), `cargo clippy`.
  `cargo fmt --check` yeni dosyalarda temiz; `exec.rs`/`mcp.rs`/`fs.rs`'teki
  biçim farkları bu değişiklikten önce de vardı.

### D. Bilinçli kapsam dışı

Merge/rebase/cherry-pick/revert, force push, remote ekleme/silme, untracked
dosya silme ve credential saklama v1'de yoktur.

---



> Kullanıcı talebi: biriken değişiklikleri incelemek, sürümü her yerde
> **v0.2.1** yapmak ve `bundles/` dağıtımlarını yeniden derlemek.

### A. İnceleme özeti (önceki oturumdan gelen, henüz yayınlanmamış iş)

Bu sürümün asıl içeriği güvenlik ve onay UX'i:

- **M5 cwd jail:** `exec_cmd` artık `root`'u zorunlu tutuyor; cwd canonicalize
  + gerçek dizin + workspace altı + bloklu bileşen (`.git` vb.) denetiminden
  geçiyor. Symlink ile dışarı kaçış reddedilir.
- **M6 git yol jail'i:** `git` FILE_ARG dışında kalıyordu; `diff --no-index`,
  `commit -F`, `show HEAD:.env`, `-C`, `--git-dir` gibi yollar artık
  `git_path_args` / `git_c_base` ile denetleniyor.
- **L1:** kullanıcı ek-allowlist'i dosya-argümanı jail'ini atlatamıyor.
- **L4 onay kartı:** `approvalDetail.ts` — exec tam komut satırı; write/patch
  tam içerik; kırpma yalnız görsel; "Tümünü göster" gerçek metni açar.
- **H2:** dosya adı/dizin blokları büyük/küçük harf duyarsız (ham segment +
  çözülen yol).
- **MCP stdio:** çocuk süreç ortamı allowlist; satır/yazma boyutu tavanı.
- **fs / blocks.json / policy:** env-prefix, gizli uzantı ve dizin bileşen
  jail'i TS/Rust senkron.
- **UI:** çoklu bekleyen onayda kısayol ipuçları, agent/policy/i18n (5 dil).

Yeni dosyalar: `src/lib/engine/approvalDetail.ts` (+ test), `Security.md`.

### B. Sürüm senkronu

- `package.json` / `package-lock.json` (kök) / `tauri.conf.json` /
  `Cargo.toml` / `Cargo.lock` (`macrocode` paketi) → `0.2.1`.
- MCP `clientInfo.version` artık sabit değil; `APP_VERSION` (`appInfo.ts`).
- `version.test.ts` `Cargo.toml` senkronunu da doğrular.
- `docs/ARCHITECTURE.md` ürün tablosu + başlık tarihi.

### C. Dağıtım

- Yerel Linux: `npm run tauri build -- --bundles deb,rpm,appimage` →
  `bundles/` altında `0.2.1` `.deb` / `.rpm` / `.AppImage` + `SHA256SUMS`.
- Windows NSIS/MSI bu makinede üretilmez (MSVC + WebView2); CI
  `release.yml` gerekir. Eski `0.1.0` Windows paketleri klasörden kaldırıldı
  ki sürüm karışmasın.

### D. Doğrulama

- `npm test` + `npx tsc --noEmit` (sürüm sözleşmesi dahil).
- Linux paket dosya adlarında `0.2.1`.

---

## 2026-10-29 — Lisans geçişi: MIT → GPL-2.0-only + README yenileme

> Kullanıcı talebi: uygulamanın lisansının **GPL-2.0-only** olarak değiştirilmesi,
> telif satırına "Gökhan Efe Balıkçı" yazılması ve tüm README'lerin yeni yapıyla
> yeniden yazılması.

### A. Lisans metni ve manifestolar

- `LICENSE`: MIT metni → **GNU GPL-2.0 tam metni**; başına proje notu eklendi
  (`MacroCode — Copyright (C) 2026 Gökhan Efe Balıkçı`).
- `package.json` + `package-lock.json` (kök paket): `"license": "GPL-2.0-only"`.
  Kilit dosyasındaki bağımlılık lisanslarına dokunulmadı.
- `src-tauri/Cargo.toml`: `license = "GPL-2.0-only"` alanı eklendi (yoktu),
  `authors` → `Gökhan Efe Balıkçı`.
- `src-tauri/tauri.conf.json`: `bundle.copyright` →
  `GPL-2.0-only · Copyright (C) 2026 Gökhan Efe Balıkçı`.

### B. Uygulama içi lisans gösterimi

- `lib/appInfo.ts`: `LICENSE = 'GPL-2.0-only'`.
- `SettingsModal/AboutTab.tsx`: lisans bağlantısı
  `opensource.org/licenses/MIT` → `gnu.org/licenses/old-licenses/gpl-2.0.html`.
- `i18n/locales/{en,tr,de,fr,es}.ts`: `settings.about.subtitle` "MIT …" → "GPL-2.0-only …".

### C. Dokümantasyon

- `README.md` + `README.tr.md` / `.de.md` / `.fr.md` / `.ru.md` yeniden yazıldı:
  badge'ler (release · platform · Tauri v2 · GPL-2.0-only), ekran görüntüsü,
  özellik tablosu, kurulum/bundle komutları, "Katkı" bölümü, lisans + telif bilgisi.
  `README.md`'deki açılışı olmayan bozuk ```` ``` ```` bloğu kaldırıldı.
- `docs/ARCHITECTURE.md`: ürün tablosunda lisans → GPL-2.0-only.
- `docs/DEVLOG.md` içindeki tarihsel MIT kayıtları değiştirilmedi (arşiv niteliği).

### D. Doğrulama

- `npm test` → 70 dosya / **559 test geçti** (version.test.ts sözleşme dahil).
- `npx tsc --noEmit` → temiz.

---

## 2026-10-27 — Dağıtım altyapısı (deb · rpm · AppImage · Windows)

> Kullanıcı talebi: `scripts/` klasöründen uygulamanın dağıtımlarının kolayca
> yapılması (AppImage, `.deb`, `.rpm`, Windows kurulumu).

### A. Bundle yapılandırması — `src-tauri/tauri.conf.json`

- `publisher`, `homepage`, `shortDescription`, `longDescription` eklendi.
- `linux.deb.depends`: `librsvg2-2` (Tauri bundler webkit2gtk + gtk3'ü otomatik
  ekler — elle eklemek tekrarlanan Depends üretiyordu, doğrulandı);
  `linux.rpm.requires` → `depends`: `webkit2gtk4.1`, `gtk3`, `librsvg2`.
- Windows: `webviewInstallMode: embedBootstrapper` (WebView2 Runtime NSIS
  kurulumuna gömülür), NSIS `installMode: currentUser` (yönetici hakkı yok),
  `languages: [English, Turkish]` + `displayLanguageSelector`.

### B. Yerel Linux betiği — `scripts/build-linux.sh` (yeni)

- `--bundles deb|rpm|appimage` seçimli (varsayılan: üçü); `--skip-install` hızlandırması.
- Ön kontrol: npm/cargo, `pkg-config` ile webkit2gtk-4.1 + gtk+-3.0; eksikse
  Debian/Fedora/Arch kurulum komutlarıyla hata. AppImage için libfuse2 uyarısı.
- `npm run tauri build -- --bundles …` → çıktıkları `bundles/` klasörüne kopyalar
  + `SHA256SUMS` üretir.

### C. Sürüm yayınlama — `scripts/release.sh` (yeni)

- `bash scripts/release.sh X.Y.Z [--dry-run]`: versiyonu senkronlar
  (package.json, package-lock.json, tauri.conf.json, Cargo.toml + Cargo.lock),
  `release: vX.Y.Z` commit + tag oluşturur ve push eder.
- Koşullar: main dalı, temiz ağaç, benzersiz tag — aksi halde net hata mesajı.

### D. CI dağıtımı — `.github/workflows/release.yml` (yeni)

- `v*` tag push'u üç işi tetikler: **linux** (ubuntu-22.04, deb+rpm+AppImage;
  testler de koşar), **windows** (windows-latest, NSIS `.exe` + `.msi`),
  **release** (artifact'ları toplar, SHA256SUMS üretir, GitHub Release'e yükler).

### E. Dokümantasyon + destek

- `docs/PACKAGING.md` (yeni): üretim tablosu, sistem bağımlılıkları, Windows CI
  akışı, NSIS notları, sorun giderme.
- `package.json`: `dist:linux`, `dist:deb`, `dist:rpm`, `dist:appimage`, `release`.
- `.gitignore` + `bundles/`. README'lere (5 dil) PACKAGING bağlantısı.
- `ARCHITECTURE.md`: script tablosu, dizin yapısı, build komutları, CI satırı.

### Doğrulama

- `bash -n` (her iki betik) + `--help`/argüman yolu çalıştırmaları temiz.
- **Gerçek derleme:** `--bundles deb,rpm` ve `--bundles appimage` uçtan uca
  koşuldu → `bundles/` altında `MacroCode_0.1.0_amd64.deb` (7.2M),
  `MacroCode-0.1.0-1.x86_64.rpm` (7.2M), `MacroCode_0.1.0_amd64.AppImage`
  (113M, WebKit gömülü) + `SHA256SUMS`.
- **Paket içeriği:** deb `Depends: librsvg2-2, libwebkit2gtk-4.1-0, libgtk-3-0`
  (tekrarsız); rpm `webkit2gtk4.1, gtk3, librsvg2`.
- **Yakalanan hata:** `--bundles deb,rpm` (virgül) `case " $BUNDLES "`
  eşleşmesini kaçırıyordu → kopyalama sessizce atlanıyordu; parse edilmiş
  `TARGETS` dizisiyle düzeltildi. `rpm.requires` alanı Tauri şemasında yok
  (`depends` olmalı) — `tauri info` ile bulunup düzeltildi.
- `npm test`: 539/539 geçti · `npm run build` (tsc + vite) temiz ·
  `npm run tauri info` config'i hatasız okuyor.

---

## 2026-10-26 — Slash komut otomatik tamamlama (inputbar öneri menüsü)

> Kullanıcı talebi: kullanılabilirliği olumlu yönde etkileyecek geliştirme planının
> ilk işi. `/` yazımında öneri çıkmıyordu; komut keşfi tek yol `/help` metniydi.

### A. Tek kaynak komut tablosu — `src/lib/commands.ts`

- `CommandSpec` + `COMMAND_SPECS` (22 komut): ad, argüman ipucu (`<...>` zorunlu ·
  `[...]` opsiyonel), `commands.desc.*` kısa açıklama anahtarı ve `requiresArg` sözleşmesi.
- `filterCommands(query)` saf filtre: önce önek, sonra içerme; `/` öneki ve
  büyük/küçük harf duyarsız (`'EX'` → `['export', 'context']`).
- `helpLines()` tablolaştı: `/help` satırları `commands.help.<ad>` kalıbından üretilir,
  `approvalModes` ara satırı korunur. Koruma: testte her komutun yardım +
  açıklama anahtarının 5 dilde varlığı doğrulanır (eksik anahtar → ham key döner).

### B. Inputbar öneri menüsü — `src/components/InputBar.tsx` + `src/styles/shell.css`

- Popup yalnızca tek satırlık `/<komut-adı>` yazımında açılır (boşluk = argüman aşaması);
  `.cmd-menu` model-dropdown desenli, inputbar'ın üstünde açılır.
- Tuşlar: `↑/↓` gezinme · `Tab` / `→` (imleç sonda) tamamlar · `Enter` gönderir ·
  `Esc` kapatır. Zorunlu argümanlı komutlarda (`/provider`, `/note`) Enter yalnız
  tamamlar, imleç argümana geçer. Onay kartı kısayolları (Enter onay / Esc reddet)
  önceleyi korur — popup onay beklerken tuş devralmaz.
- `submit()` ham metin override'ı aldı (popup Enter birleştirmesi state yarışına girmez);
  gönder butonu `onClick={() => submit()}` ile MouseEvent sızıntısına kapandı.
- İpuçları satırı: `<kbd>/</kbd> komut önerisi` eklendi.

### C. i18n + test

- Yeni anahtarlar tr/en/de/fr/es'e eşit eklendi: `commands.desc.*` (22 kısa açıklama),
  `input.hint.commands`, `input.slashMenuAria`, `input.cmdHint`. Parite testi yeşil.
- `commands.test.ts` +7 test: tablo bütünlüğü (benzersiz ad + 5 dilde anahtar),
  `requiresArg` sözleşmesi (`provider`/`note`), filtre önceliği ve `/help` satır sayısı.

### Doğrulama

- `npm test`: 522/522 geçti · `npm run build` (`tsc --noEmit` + vite) temiz.

---

## 2026-10-26 — Kopyalama + konuşma içi arama (Ctrl+F)

> Kullanılabilirlik planının ikinci işi: içerik yakalama. Mesaj başına kopyalama
> `MessageLine`'da zaten vardı ama hiçbir yere bağlanmamıştı (ölü kod); konuşma
> içinde arama hiç yoktu.

### A. Pano katmanı — `src/lib/clipboard.ts` (yeni) + `src/hooks/useCopy.ts` (yeni)

- `copyText` (`navigator.clipboard` + textarea/execCommand fallback) `markdown.ts`
  içinden çıkarılıp `lib/clipboard.ts`'e taşındı — tek kaynak; markdown.ts import eder.
- `useCopy()` hook'u: kopyala + toast geri bildirimi (`message.copyOk` / `copyFail`),
  tüm bileşenler ortak kullanır.

### B. Mesaj kopyalama + `/copy` komutu

- **Terminal → MessageLine `onCopy` bağlantısı:** satır üstünde kopyala butonu artık
  canlı (eskisi `onCopy` prop'u hiç geçilmiyordu). `MessageLine`'a arama vurgusu için
  `className` / `dataLineKey` props'ları da eklendi (memo karşılaştırması genişletildi).
- **`/copy [md|json]`** (`App.tsx` motor dalı): oturum transkriptini panoya yazar
  (markdown varsayılan, `json` → `/backup` zarfı); geri bildirim terminal satırı.
  `COMMAND_SPECS`'e kaydedildi → popup'ta ve `/help`'te görünür.

### C. Konuşma içi arama — `src/lib/search.ts` (yeni) + `Terminal.tsx`

- Saf motor: `findHits` (satır bazlı, büyük/küçük harf duyarsız) + `stepHit`
  (wrap-around tur navigasyonu). Markdown kaynağı aranır, render edilmiş DOM değil.
- `Ctrl+F` (window dinleyicisi, giriş alanı odakta bile) → üstte arama çubuğu:
  sayaç (`2 / 5`, `aria-live`), `Enter`/`Shift+Enter` gezinme, `Esc`/✕ kapatır ve
  **giriş alanına odak döner** (`InputBar.focusRef`). Oturum değişince kapanır;
  ayarlar modalı açıkken devre dışı (`searchEnabled`).
- Eşleşen satırlar `match-hit`, aktif eşleşme `match-current` (accent kenarlık) ile
  vurgulanır ve `scrollIntoView({block:'center'})` ile ortalanır; streaming yapışması
  (`stickRef`) arama sırasında kapatılır. Eşleşme araması O(1) `hitMap` ile.

### D. i18n + test + doğrulama

- 5 dile eşit eklendi (9 anahtar): `commands.help.copy` / `commands.desc.copy` /
  `commands.copyEmpty` / `commands.copyDone` / `commands.copyFailed`,
  `terminal.searchAria` / `searchPlaceholder` / `searchCount` / `searchHint`.
- `search.test.ts` (yeni): 7 test (boş sorgu, duyarsızlık, sıra, wrap-around,
  geçersiz indeks). `/help` satır sayısı testi `COMMAND_SPECS.length` ile kendini
  günceller (23 komut + 2).
- `npm test`: 529/529 geçti · `npm run build` temiz.

---

## 2026-10-27 — Oturum yönetimi (yeniden adlandırma, onaylı silme, geçmiş persist, kısayollar)

> Kullanılabilirlik planının üçüncü işi: oturumlar yalnız silinebiliyordu (onaysız),
> yeniden adlandırılamıyordu; ↑↓ giriş geçmişi restart'ta sıfırlanıyordu.

### A. Store + genel onay katmanı

- **`store/session.ts` → `renameSession(id, name)`:** trim + 60 karakter kesme;
  boş ad yok sayılır (satır kaybolmasın); `updatedAt`'e dokunulmaz (grup sırası
  oynamaz). Bilinmeyen id no-op.
- **`ConfirmDialog` taşındı:** `SettingsModal/ConfirmDialog.tsx` →
  `components/ConfirmDialog.tsx` (importlar `./icons` + `../hooks/useFocusTrap`
  olarak güncellendi; SettingsModal import'u `../ConfirmDialog`). Davranış aynı:
  `alertdialog` · Esc=iptal · Enter=onay · kendi odak döngüsü.

### B. Sidebar — satır içi yeniden adlandırma + onaylı silme

- Satır `<button>` → **`div role="button"`** yapıldı (içinde gerçek `<button>`
  eylemler geçersiz HTML'den kurtuldu; a11y kazancı). Klavye: Enter/Space seçer.
- **Yeniden adlandırma:** çift tık veya hover'da kalem butonu (`pencil` ikonu
  eklendi) → satır içi `.session-rename` input (açılışta odak + ad seçili).
  `Enter` kaydet · `Esc` iptal (blur→commit yarışına karşı `skipBlurRef` bayrağı) ·
  blur commit. `aria-label` mevcut adla dinamik.
- **Silme:** `role="button"` span → gerçek `<button>` (`trash` ikonu); ✕ yerine
  çöp kutusu. Doğrudan silme yok — App kökündeki genel `confirmState`'e bağlanır
  (danger + odak **iptalde**; onayda `deleteSession`).

### C. Giriş geçmişi persist — `hooks/useKeyHistory.ts`

- `macrocode-keyhistory` localStorage anahtarı: modül düzeyinde tek depo
  (InputBar tek instance), ilk erişimde yüklenir, `push` yazma anında kalıcı yazar
  (son 50, zincir tekrar temizliği korunur).
- `parseStoredHistory(raw, limit)` saf ayrıştırıcı: bozuk JSON / uygunsuz tip /
  boş- whitespace öğeler → güvenli şekilde elenir (uygulama çökmez).
- `resetKeyHistory()` dışa aktarıldı ve **`/reset` komutuna bağlandı**
  (`App.tsx` → `resetSession`: session + compaction özetinden sonra giriş geçmişi
  de temizlenir). `useKeyHistory().reset()` aynı çekirdeği çağırır.

### D. Global kısayollar — `App.tsx` + InputBar

- Pencere seviyesi `keydown`: **`Ctrl+N`** yeni oturum · **`Ctrl+Tab`** /
  **`Ctrl+Shift+Tab`** oturumlar arasında döngü. Modifier'lı olduğundan IME'den
  bağımsız (Faz 4 `isComposing` guard'ı bu kısayolları kapsamaz); ayarlar modalı
  açıkken devre dışı. `preventDefault` ile WebView varsayılanları (yeni pencere /
  sekme değişimi) bastırılır.
- InputBar ipucu satırı: `<kbd>Ctrl+N</kbd> yeni oturum`.

### E. i18n + test + doğrulama

- 5 dile eşit eklendi (6 anahtar): `sidebar.renameSession` / `renameAria` /
  `confirmDeleteTitle` / `confirmDeleteMessage` / `confirmDeleteOk`,
  `input.hint.newSession`.
- `session.test.ts` +4 (`renameSession`: trim, boş ad, 60 kesme, bilinmeyen id) ·
  `useKeyHistory.test.ts` (yeni): +6 (`parseStoredHistory` girdi matrisi +
  `historyPush` limit/tekrar sözleşmesi).
- `npm test`: 539/539 geçti · `npm run build` (`tsc --noEmit` + vite) temiz.

---

## 2026-10-27 — Performans + dilbilgisi (IME, iptal, stream throttle, i18n temizliği, tekrar dene)

> Kullanılabilirlik planının dördüncü işi: akış performansı, IME/erişilebilirlik
> açıkları ve kullanıcıya görünen sabit Türkçe metinler.

### A. IME `isComposing` guard'ı

- **`InputBar`:** textarea `onKeyDown` başında `e.nativeEvent.isComposing` kontrolü —
  bestesi sürerken Enter göndermez, `↑/↓` geçmişi çağırmaz, `Ctrl+L` tetiklenmez
  (Japonca/Çince/Korece giriş bozulmaz).
- **App global kısayolları** ve **Terminal Ctrl+F** dinleyicileri de
  `e.isComposing` ile kapatıldı.

### B. `Ctrl+C` akış iptali

- App pencere dinleyicisinde: **metin seçiliyse** varsayılan kopyalamaya bırakılır;
  **seçim yoksa ve akış sürüyorsa** (`store.isStreaming`) `preventDefault` + `abort()`
  (stream + agent run birlikte). `abort` artık `useCallback` (dinleyici yeniden
  kurulmaz); dinleyici bağımlılıkları `[settingsOpen, streaming, abort]`.

### C. Stream throttle — `MessageLine`

- Streaming sırasında markdown **trailing-edge throttle** (`STREAM_RENDER_MS = 50`):
  her delta'da tam parse yerine en fazla 50ms'de bir `setRendered`; eski zamanlayıcı
  her içerik değişiminde iptal edilip yeniden planlanır (son içerik garanti).
  Akış bitince `isStreaming` etkisi içeriği **anlık** senkronlar (kayıp yok).
- Kopyala butonu tam `content`'i kopyalar (throttled değil); memo karşılaştırması
  `onRetry`'yı da kapsar.

### D. Sabit Türkçe metinlerin i18n'e taşınması

- **`useAgent.ts` (11 nokta):** `(boş)` önizlemesi, workspace/özel uç/api anahtarı/
  tools-desteksiz model/boş yanıt hataları, "reddedildi" satırları (×2) ve
  "⏸ onay bekleniyor … [Enter onayla / Esc reddet]" satırı (×2) → `t()` anahtarları.
  **İki mevcut anahtar yeniden kullanıldı:** `agent.noWorkspace` (metin birebir aynı
 ydı) ve `agent.cannotRestart`.
- **`markdown.ts` (3 nokta):** kod bloğu kopyala butonu metni + `aria-label`
  (`{lang} kodunu kopyala`) → `markdown.copyBtn` / `markdown.copyCode`.

### E. Hata satırında "tekrar dene"

- `ExtraLine.retry?: () => void` (yalnız bellek içi) → `ViewLine` → `MessageLine`
  `onRetry` → `.log-err` altıda `refresh` ikonlu buton (`message.retry`).
- App'in iki hata yolu (agent + düz akış) `retry: () => handleSendRef.current?.(trimmed, images)`
  bağlar — aynı girdi tüm pipeline'dan (root/onay/komut kontrolü dahil) yeniden geçer.
  `pushExtra` imzası `Omit<ExtraLine, 'id' | 'ts'>` olarak genişletildi
  (`TerminalLine`/`ToolEvent` import'u App'den düştü).

### F. i18n + doğrulama

- 10 anahtar × 5 dil: `message.retry`, `markdown.copyBtn`, `markdown.copyCode`,
  `agent.previewEmpty`, `agent.errCustomEndpoint`, `agent.errNoTools`,
  `agent.errNoApiKey`, `agent.errEmptyReply`, `agent.rejected`,
  `agent.pendingLine`.
- `npm test`: 539/539 geçti · `npm run build` (`tsc --noEmit` + vite) temiz.

---

## 2026-10-27 — Görsel giriş sürtünmesi (yapıştırma + sürükle-bırak)

> Kullanılabilirlik planının beşinci işi: görsel ekleme yollarını tek hatta
> toplayıp panodan yapıştırma ve sürükle-bırak desteği eklemek.

### A. Tek attach hattı: `attachImages`

- `onFiles` → **`attachImages(files: FileList | File[])`** olarak yeniden adlandırıldı
  ve `File[]` kabul edecek şekilde genişletildi (paste `getAsFile()` File[] verir).
- Kurallar aynı ve tek yerde: odaya göre dilim (max 4 → `input.maxImages`), yalnız
  `image/*` (`input.onlyImages`), ≤1568px JPEG 0.85 (`downscaleImage`) — buton,
  paste ve drop arasında çift davranış yok.

### B. Panodan yapıştırma

- Textarea `onPaste`: `clipboardData.items` içinde `kind === 'file'` + `image/*`
  varsa `preventDefault` + `attachImages(imgs)`; **yalnız metin varsa varsayılan
  yapıştırma akmaya devam eder** (kod/metin bloğu kopyalama bozulmaz).

### C. Sürükle-bırak

- `.inputbar-inner` üzerinde `onDragEnter/Over/Leave/Drop`:
  - `dragover` yalnız `Files` tipinde engellenir + `dropEffect = 'copy'`;
    **her koşulda `preventDefault`** (aksi hâlde webview dosyayı açmaya çalışır).
  - `dragDepthRef` sayacı: çocuk elemanların `dragleave`'i highlight'ı titretmez.
  - `.dropping` sınıfı → kesikli accent outline; `dragOver` iken `drop-hint`
    katmanı (`role="status"`, `input.dropHint`) input'u örter.
  - `drop` → sayaç sıfırlanır, highlight kalkar, `attachImages(dataTransfer.files)`.

### D. Streaming kapsamı + i18n + doğrulama

- Buton streaming'de gizliyken paste/drop da **yok sayılır** (plandaki "buton
  mevcut davranışla aynı" maddesi); drop yine de engellenir ki webview dosyayı
  açmasın.
- Yeni anahtar: `input.dropHint` × 5 dil (tr/en/de/fr/es — parite testi yeşil).
- `npm test`: 539/539 geçti · `npm run build` (`tsc --noEmit` + vite) temiz.
- Elle QA: Ctrl+V ile görsel ekleme, masaüstünden sürükle-bırak (vurgu + ipucu),
  4 sınırı → `input.maxImages`, metin dosyası → `input.onlyImages`, streaming'de
  bırakma → yok sayılır, EN/DE/FR/ES `input.dropHint`.

---

## 2026-10-28 — Gösterim & polish (streaming rozeti, aria-live, ortak model dropdown, cap uyarısı)

> Kullanılabilirlik planının son işi (Faz 7): görünürlük/erişilebilirlik ve
> tekrar eden model seçim arayüzünün tek bileşende toplanması.

### A. StatusBar streaming rozeti

- `isStreaming` prop'u (`pendingCount` deseniyle): akış sürerken nabız atan
  `.stream-dot` + `status.streaming` metni. `statusbar` zaten `role="status"`
  (canlı bölge) — metin akış başlangıcında ekran okuyucu tarafından duyurulur;
  bitişte düğüm kaldırılır (kaldırma duyurulmaz). `prefers-reduced-motion`
  global koruması nabız animasyonunu da kapatır.

### B. Terminal aria-live

- `.terminal-view` → `role="log" aria-live="polite" aria-relevant="additions"`:
  yalnız **yeni satırlar** duyurulur (akışta metin değişimi sessiz — spam yok).
  Streaming caret zaten `aria-hidden`.

### C. Ortak `ModelDropdown.tsx`

- Titlebar'ın ~100 satırlık dropdown'ı **`components/ModelDropdown.tsx`**'e
  çıkarıldı: arama + sağlayıcı gruplama + yetenek rozetleri + "anahtar ekle"
  satırı + klavye gezinimi (↑↓ Home End Enter Esc, `data-idx` scroll).
  Tetikleyici tüketicide kalır; `models`/`locked` listesini tüketici süzer
  (Titlebar: anahtar + devre dışı süzgeci; ayarlar: `modelView(draft)`).
- **`ModelPicker` datalist'ten vazgeçti**: form alanındaki tetikleyici +
  `anchor="field"` panel. `locked` + `onOpenSettings` + `extraLabel` prop'ları
  eklendi; `emptyLabel` → panelde temizleme satırı ("aktif modeli kullan"),
  bilinmeyen değer → extra satır.
- **ChatTab özetleyici `<select>`** (optgroup'lu) ModelPicker'a döndü;
  `onOpenProviders` prop'u eklendi → "anahtar ekle" satırı sağlayıcılar
  sekmesine atlama yapar (ModelsTab'daki mevcut desenle aynı). Sağlayıcı
  `<select>` (özetleyici — sağlayıcı aşaması) korunur.
- **Esc/klavye ayrıştırması:** panel dinleyicisi window yerine panelin
  React `onKeyDown`'una taşındı — ayarlar modalında Esc **yalnız paneli**
  kapatır (`stopPropagation` modalın React handler'ını geçirmez), panel
  dışındaki alanların ok tuşları ele geçirilmez. Buton odakta Enter native
  tıklamaya bırakılır (çakışma yok).
- ModelsTab: `selectModels` IIFE kaldırıldı (liste arama kutusuna bağlılık
  çözüldü) → `models={view.visible}`; seçim davranışı panelin kendi aramasıyla.

### D. Extras cap 200 uyarısı

- `pushExtra`'ya **ilk kırpma** tespiti: `extrasCountRef` (pushExtra içinde
  senkron sayaç — aynı tick'teki 1000 satırlık komut döngüsünde bile doğru)
  + `extrasCappedRef` (oturum başına tek uyarı; `clearView` sayacı sıfırlar,
  bayrağı bırakmaz; silinen oturumlarda iki ref de budanır). Uyari satırı
  `sys` + `extrasCapped` ("/// eskiler görünümden atıldı · /export ile yedekle").
- Karar **updater dışında** alınır (StrictMode'da updater çift çalışır —
  yan etki saf değil). Komut çıktıları artık tek tek `pushExtra` ile eklenir
  (cap + uyarı tek yerde yaşar; eski toplu `setExtrasBySession` bloğu kaldırıldı).

### E. i18n + doğrulama

- 2 anahtar × 5 dil: `status.streaming`, `extrasCapped` (parite yeşil).
- `npm test`: 539/539 geçti · `npm run build` (`tsc --noEmit` + vite) temiz.
- Elle QA: akışta statusbar rozeti + nabız; ekran okuyucu ile yeni satır
  duyurusu (oturum değişiminde tüm içerik duyurulabilir — `key` yeniden
  bağlama); Titlebar/ayarlar model seçimi aynı panel + aynı arama; panel açıkken
  Esc → yalnız panel kapanır (modal açık kalır); özetleyici "aktif modeli
  kullan" temizleme satırı; EN/DE/FR/ES `status.streaming` + `extrasCapped`;
  200+ satırlık komut sonrası cap uyarısı tek sefer görünür.

---

## 2026-10-28 — Agent çalışma modları (build / plan / ask) + sağlayıcı hata netliği

> Kullanıcı işi: agent'ın her oturumda aynı yetkiyle çalışması yerine üç çalışma
> moduna bölünmesi — inşa (tam yetki), planlama (salt-okunur) ve danışma (okuma +
> cevap). Yanında sağlayıcı hata mesajlarının okunabilirliği.

### A. Agent modları — motor

- **`types`: `AgentMode = 'build' | 'plan' | 'ask'`** + `Session.agentMode`
  (persist; yeni oturum `build`). Store: `setAgentMode(sessionId, mode)`.
- **`engine/agentModes.ts`** (saf + testli):
  - `filterToolsForMode`: build → tüm araçlar; plan → yalnız salt-okunur
    (`read_file`, `list_dir`, `grep`, `glob`, `todo`, `plan`); ask → inceleme
    (`read_file`, `list_dir`, `grep`, `glob` — plan/todo da yok).
  - `getDisallowedToolsForMode`: plan/ask → `edit_file`, `write_file`,
    `propose_patch`, `exec`, `subagent` (ikinci savunma hattı: model unutursa
    motor reddeder).
  - `getModePrompt`: modun sistem promptuna eklenen kısa talimat.
- **`engine/agent.ts`**: `AgentDeps.agentMode`; araç listesi
  `CORE_TOOLS(+extra)` → `filterToolsForMode`; `effectiveDisallow` =
  `disallowTools` ∪ mod yasağı; red mesajı modu söyler
  ("bu mod bu aracı kullanamaz"). Mevcut salt-okunur `disallowTools` davranışı
  aynen korunur (birleşim).
- **`useAgent`**: gönderim ve **run devamında** (`restorePendingRuns`) mod +
  `getModePrompt` systemPrompt'a eklenir.

### B. Agent modları — arayüz ve komutlar

- **`ModeSelector.tsx`**: `InputBar`'da rozet + açılır seçici (ikon/renk:
  🔧 build · 📋 plan · 💬 ask), streaming'de gizli/devre dışı.
- **StatusBar**: `sb-mode-tag` — aktif mod + açıklama tooltip'i.
- **Komutlar** (`COMMAND_SPECS` + help): `/mode [m]` (yoksa mevcudu gösterir),
  `/build`, `/plan`, `/ask` → `setAgentMode` + `sys` satırı; geçersiz argüman
  `commands.modeInvalid`.
- **i18n**: `mode.*` ×6, `commands.mode*` ×3, `commands.desc.*`/`commands.help.*`
  ×8 ×5 dil.

### C. Sağlayıcı hata netliği

- `common.ts`: **`httpErrorMessage`** — JSON govdeden `{error:{message,code}}` /
  `{message}` ayıklanır (düz metin govde sınırlı); **402 →
  `errors.insufficientBalance`**; status'suz SSE hataları için
  `isInsufficientBalanceMessage` (DeepSeek/OpenRouter bakiye kalıpları).
- `openaiCompatible.ts`: SSE error objesindeki `code` (ör. 402) status'a çevrilir.
- `errors.insufficientBalance` ×5 dil.

### D. Doğrulama + elle QA

- `npm test`: **559/559** (70 dosya — `agentModes.test.ts`, `common.test.ts` yeni)
  · `npm run build` temiz.
- Elle QA: `/plan` sonrası `edit_file`/`exec` reddi + mod hata satırı; `/ask`'te
  yazma/komut yok; `/mode plan` → StatusBar rozeti + sys satırı; streaming'de
  ModeSelector gizli; bakiyesiz sağlayıcıda 402 hatası yerine Türkçe "yetersiz
  bakiye" mesajı; yeni oturum `build` ile açılır (persist).

---

## 2026-10-25 — Klasör Seçme Altyapısı (workspace picker + doğrulama + UI giriş noktaları)

> Kullanıcı talebi: "AI modelinin çalışabilmesi için proje klasörü seçme altyapısı ekle".
> Agent motoru (fs/shell/patch tool'ları + onaylar) zaten vardı; bu iş, klasörün
> güvenli ve kullanışlı **seçilmesini** sağlar — önceden `/root <mutlak-yol>`
> doğrulamasız elle yazımı tek yöntemdi.

### A. Yerel klasör diyaloğu (Rust + JS plugin)

- **`src-tauri/Cargo.toml`** → `tauri-plugin-dialog = "2"` (2.8.3 — JS paketiyle aynı sürüm).
- **`src-tauri/src/lib.rs`** → `.plugin(tauri_plugin_dialog::init())` (tek satır; diğer Rust kodu yok).
- **`src-tauri/capabilities/default.json`** → `dialog:default` izni.
- **`package.json`** → `@tauri-apps/plugin-dialog` ^2.8.3.
- CSP değişikliği gerekmez (diyalog native; Linux'ta xdg portal hazır).

### B. Çekirdek katman — `src/lib/workspace.ts` (yeni) + `workspace.test.ts`

- Saf fonksiyonlar: `normalizeRoot` (trim + `\`→`/` + sondaki ayraç), `labelOfRoot`,
  `rootForbidCode` (reddetme kodları: `empty|relative|root|home|sensitive` — dosya
  sistemi kökleri [`/`, `C:`], sistem dizinleri [`/etc`, `C:/Windows`…], home bütünü
  [/home/x · /Users/x · C:/Users/x], hassas adlar [.ssh/.gnupg/.aws/AppData…]
  derin bileşende bile). `node_modules/.git` gibi blocks.json adları bilinçli
  olarak bulaşmaz — bu adlı meşru proje klasörleri kabul edilir.
- `rootForbidKey` → i18n anahtarı (`workspace.forbid.*`); `validateRootInput`
  → `{ok:true, root, label}` | `{ok:false, key}` (`key`: `TranslationKey`-tiple).
- `checkRootExists` → mevcut Rust `list_dir` jail komutu üzerinden varlık/dizinlik
  kontrolü (yeni Rust komutu eklenmedi; tek doğruluk kaynağı jail). Tarayıcı-dev'de kontrolsüz geçer.
- `pickWorkspaceFolder` → `dialog.open({directory:true})` köprüsü; Tauri dışında `null`.
- `src/lib/workspace.test.ts` (yeni): saf katman + `pushRecent` için 13 test.

### C. `/root` komut katmanı — `App.tsx` (tek yol: `applyRoot` + `runRootCommand`)

- **Argümansız `/root`:** Tauri'de yerel diyaloğu açar; seçilince doğrulama+apply,
  iptalde mevcut workspace bilgisini gösterir. Tarayıcı-dev'de eski usage/bilgi davranışı.
- **`/root <yol>`:** artık aynı doğrulamadan geçer — hata seçim anında düşer
  (`✗ klasör bulunamadı`, `✗ hassas dizin…` — eskiden ilk agent turunda patlıyordu).
- **`/root off`** (yeni): `clearWorkspace()` (store'da ölü aksiyondu) + bilgi satırı.
- **`/root 1..5`** (yeni): son klasörlerden hızlı geçiş.
- **Boot kontrolü** (yeni): persist edilmiş kök artık yoksa `!` uyarı satırı
  (`workspaceNotFound`) — otomatik silme yok, kullanıcı karar verir.
- Tekilleştirme: eski `App.tsx` label/split kopyaları → `labelOfRoot` tek kaynak.

### D. UI giriş noktaları

- **`Titlebar.tsx`:** pasif `workspace-chip` span → buton + açılır **workspace menüsü**
  (Klasör seç… / Son klasörler [son 5, ✕ listeden sil] / Workspace'i kaldır).
  `dropdown-backdrop` + Esc kapatma + model menüsüyle karşılıklı dışlama.
- **`StatusBar.tsx`:** klasör rozeti `span(clickable)` → gerçek buton
  (tıkla → diyalog; mevcut `btn-reset` sınıfı).
- **`Terminal.tsx` + `Welcome.tsx`:** boş oturumda workspace yoksa
  "Agent modu için proje klasörü seç · /root" butonu (prop zinciriyle `/root` yoluna bağlı).
- **CSS:** `shell.css` → `.ws-menu*` bloğu + chip hover/open durumu; `message.css` → `.welcome-hint`.

### E. Recents — `store/workspace.ts`

- `recent: WorkspaceRecentEntry[]` (max 5, `pushRecent` saf: başa alma + dedupe + cap).
- `removeRecent` / `removeRecentAll` aksiyonları. Persist anahtarı değişmedi
  (`macrocode-workspace`) — eski kullanıcıda `recent` boş başlar.

### F. i18n (5 dil — tr kaynak)

- Yeni: `workspace.pick/recents/recentsNone/remove/removeRecent`
  + `workspace.forbid.{empty,relative,root,home,sensitive}`,
  `commands.workspaceNotFound/workspaceCleared/workspaceRecentEmpty`,
  `titlebar.workspaceMenu`, `status.workspaceTitle`, `welcome.agentHint`.
- Güncellendi: `commands.help.root` + `commands.rootUsage` (yeni kullanım metinleri).

### G. Doğrulama

- `npm test` → **515 passed** (66 dosya; 13 yeni workspace testi dâhil).
- `npm run build` → `tsc --noEmit` + vite ✓.
- `cargo check` → tauri-plugin-dialog 2.8.3 + rfd 0.16.1 ✓.
- Kapsam dışı (bilinçli): sandbox jail/policy/onaylar **dokunulmadı** — bu iş sadece
  seçim sürecini sağlamlaştırır.

---

## 2026-10-21 — Faz 13 · Kaydet Geri Bildirimi (toast) + Sürüm Tek Kaynak (Faz 4 + 5)

> Kullanıcı talebi: "Faz 4 ve 5'i aynı anda yap". Bu kayıt iki fazı kapsar:
> **(4)** Kaydet geri bildirimi + keystore hata yutmayı bırakma,
> **(5)** Sürüm tek kaynak + Hakkında sekmesi tam.

### A. Toast bildirim kanalı (Faz 4)

- **`src/lib/toast.ts`** (yeni): sıfır bağımlılık, React dışı modüllerden de
  çağrılabilir — `showToast(msg, kind)` · `toast.ok/err/info` · `dismissToast(id)` ·
  `subscribeToasts(listener)` · `toastItems()` · `clearToasts()`.
  Süre: başarı 3 sn / hata 6 sn / `0` = elle kapanır. **Flood koruması:** en fazla 4.
- **`src/components/Toast.tsx`** (yeni): `ToastHost` — uygulama kökünde bir kez
  mount (`App.tsx`). `role="status"` + `aria-live="polite"` (ekran okuyucu).
  Konum: sağ alt, durum çubuğunun üstünde (`styles/toast.css`).
- **Kritik düzeltme — `save()` artık hata yutmuyor:**
  Önceden tüm keystore yazmaları `.catch(() => {})` ile sessizce yutuluyordu;
  kullanıcı "kaydettim" sanıp **API anahtarını kaybedebiliyordu**.
  Artık: her iş `Promise.allSettled` ile toplanır, başarısız olanlar **etiketiyle**
  (hangi sağlayıcı) hata toast'ında gösterilir ve **modal açık kalır** (tekrar
  deneyebilir). Başarılıysa "Ayarlar kaydedildi" toast'ı + modal kapanır.
- Hakkında sekmesindeki pano kopyalama da toast ile bildiriliyor.

### B. Sürüm tek kaynak (Faz 5)

- **`vite.config.ts`** → `package.json` okunur, `define` ile gömülür:
  `__APP_VERSION__` · `__REPO_URL__` (repository.url veya homepage).
- **`src/vite-env.d.ts`** → global bildirimler (`declare const`).
- **`src/lib/appInfo.ts`** (yeni): `APP_VERSION` · `REPO_URL` · `LICENSE` ·
  `PLATFORMS` · `APP_NAME`. Uygulama içinde **sabit sürüm yazılmaz** —
  `AboutTab.tsx`'deki `const APP_VERSION = '0.1.0'` kaldırıldı.
- **`src/lib/version.test.ts`** (yeni): package.json ↔ tauri.conf.json sürüm
  senkronu + ürün adı + bundle telif hakkı + gömülen sürüm eşleşmesi.
- `package.json` → `license` · `homepage` · `repository` alanları eklendi
  (repo URL'si kullanıcı tarafından doldurulacak — bağlantı boşsa Hakkında'da
  "Kaynak kod" butonu **gizlenir**).

### C. Hakkında sekmesi tamamlandı

- **Logo** artık inline SVG kopya değil → `public/macrocode-logo.svg` (tek kaynak).
- **Bilgi ızgarası:** Sürüm · Lisans (MIT) · Platform · Model kataloğu
  (43 model · 7 sağlayıcı — `settings.about.modelCount` **ölü anahtardan canlıya**).
- **Veri konumları:** Rust `get_app_paths` komutu (`commands/paths.rs`, yeni) →
  `app_data_dir` + `keys.json` + `sessions.db` yollarını döndürür; About
  sekmesinde **kopyalanabilir** olarak gösterilir. Tarayıcı-dev'de konum yoksa
  açıklama satırı gösterilir.
- **Kaynak kod** bağlantısı (`REPO_URL` doluysa) + **Lisans · MIT** bağlantısı.
- **Ölü UI kaldırıldı:** devre dışı "Güncelleme yok" butonu (updater altyapısı yok).
- **Ölü i18n anahtarları silindi** (6 × 5 dil): `settings.about.title` ·
  `noUpdate` · `noUpdateTitle` · `noUpdateNote` · `licenseValue` · `privacyTitle`.

### D. i18n

- 11 yeni anahtar × 5 dil (`settings.save.ok` · `settings.save.failed` ·
  `settings.about.*`).
- `settings.save.failed` `{count}` taşıyor → İngilizcede **çoğul nesnesi**
  (i18n sözleşmesi) — 5 dilde çoğul biçim.

### E. Test & doğrulama

- `src/lib/toast.test.ts` (yeni, 9 test): ekleme · abonelik · dismiss · flood
  koruması · süreler · otomatik kapanma · kısa yollar.
- `src/lib/version.test.ts` (yeni, 8 test): sürüm senkronu / ürün adı / telif /
  gömülen sürüm / repo URL biçimi.
- `npm run test` → **65 dosya / 495 test geçti** (Faz 3'den sonra 63 / 478).
- `npm run build` → temiz · `cargo fmt/clippy/test` → temiz.
- **Playwright + Firefox:** Kaydet → "Settings saved." toast'ı · modal kapandı ·
  Hakkında sürüm rozeti `v0.1.0` · 4 bilgi hücresi · logo `<img>` ·
  sürüm kopyalama toast'ı · toast 3 sn sonra kapandı · konsol hatası yok.
- README'ye **yayın öncesi kontrol listesi** eklendi (sürüm senkronu + repo URL).

---

## 2026-10-21 — Faz 13 · Sekme İçeriklerinin Ayrıntılandırılması (Faz 3)

> Faz 2'de bölünen sekmelerin içi bu fazda dolduruldu: sağlayıcı kartlarına
> konsol bağlantısı + toplu test, MCP sekmesi native checkbox yerine `Switch` +
> maskeli env + araç listesi, shell allowlist doğrulaması.

### A. Sağlayıcılar

- **4 bölüm:** Bulut sağlayıcıları (6 kart) · Yerel sağlayıcı (Ollama) ·
  Özel taban URL · Özel uçlar. (Önceden hepsi tek ızgara + alt alta listeydi.)
- **`PROVIDER_DEFS` zenginleştirildi** (7 sağlayıcı): `keyUrl` (konsol bağlantısı) ·
  `keyUrlLabel` (görünen alan adı) · `defaultBaseUrl` (fabrika adresi).
  → Her kartta **"Anahtar al · console.anthropic.com"** gibi bir dış bağlantı.
- **"Tümünü test et"** butonu: 7 sağlayıcıyı sırayla test eder (test sırasında
  buton "test ediliyor…" durumuna geçer).
- **Aktif sağlayıcı rozeti:** kayıtlı `currentProvider` ile eşleşen kartta
  yeşil "aktif" çipi.
- **Base URL override:** placeholder artık **fabrika adresini** gösteriyor;
  dolu olduğunda **"sıfırla"** butonu çıkıyor (kaydetmede de temizleniyor).
- **Durum rozeti ipucu:** "bağlı / anahtar geçersiz (kopyalarken boşluk olmasın) /
  ağ hatası (internet bağlantısı)".
- **Erişilebilirlik:** her alan `id` + `<label htmlFor>` ile eşleşiyor;
  `SecretCard.fieldId` ölü prop'u kaldırıldı.
- Ollama etiketi "Ollama URL" → **"Ollama"** (sağlayıcı adı; adres ayrı alanda).

### B. MCP

- Native `<input type="checkbox">` → **`Switch`** bileşeni (uygulama ile tutarlı).
- **Env değerleri maskeleniyor:** `maskEnvText()` (8 karakterlik `•`) — alan
  varsayılan **salt-okunur ve gizli**, "Göster/Gizle" butonu ile açılır.
- **Keşif artık araç listesi döndürüyor:** `McpDiscovery.tools` (ad + açıklama).
  Keşif yapıldıysa "İzinli araçlar" **çoklu seçim** listesine dönüşüyor;
  keşif yoksa serbest metin alanı kalıyor.

### C. Sohbet

- **Shell allowlist doğrulaması:** geçersiz satırlar kırmızı uyarı olarak
  gösteriliyor ("1 satır geçersiz ve yok sayılıyor: rm -rf /").
  Kural **motorla aynı** — `engine/policy.ts` → `parseCustomLine` tek kaynak;
  `rm` hiçbir tabloda gevşemez.

### D. i18n

- 17 yeni anahtar × 5 dil (`settings.providers.*` · `settings.mcp.*` ·
  `settings.chat.allowListInvalid`).
- `settings.chat.allowListInvalid` `{count}` taşıyor → **İngilizcede çoğul nesnesi**
  (i18n sözleşmesi) — 5 dilde çoğul biçime alındı.

### E. Test & doğrulama

- `SettingsModal/env.test.ts` (yeni, 15 test): `maskEnvText` (maske/gizleme) ·
  `allowListIssues` (rm/geçersiz komut/boş-yorum) · `parseEnvText`/`serializeEnv`
  gidiş-dönüş.
- `npm run test` → **63 dosya / 478 test geçti** (Faz 2'den sonra 62 / 463).
- `npm run build` → temiz · `cargo fmt/clippy/test` → temiz.
- **Playwright + Firefox:** 4 sağlayıcı bölümü · 7 "Anahtar al" bağlantısı ·
  "Test all" butonu · base URL "sıfırla" çalışıyor · MCP'de 0 native checkbox ·
  env alanı varsayılan salt-okunur ve maskeli (`API_KEY=••••••••`) ·
  allowlist uyarısı görünüyor · konsol hatası yok.

---

## 2026-10-21 — Faz 13 · Ayarlar Kabuğu: Kullanıcı Dostu Modal (Faz 1)

> Kullanıcı talebi: "ayarları detaylıca düzenleyelim, daha kullanıcı dostu hale
> getirelim, yayına hazır hale getirelim". Kararlar: **7 sekme + iç alt sekmeler**,
> sürüm `0.1.0` (ilk halka yayını), yayın kapsamı = sürüm tek kaynak + Hakkında
> sekmesi + Kaydet geri bildirimi (toast). Bu kayıt **Faz 1'i** (modal kabuğu) kapsar.

### A. Kaydedilmemiş değişiklikle kapatma

- `Escape` · overlay tıklaması · **yeni X butonu** · "Vazgeç" → hepsi `requestClose()`
  üzerinden geçer; `dirty` ise `ConfirmDialog` açılır.
- `components/SettingsModal/ConfirmDialog.tsx` (yeni): `Escape` → iptal,
  `Enter` → onay, `role="alertdialog"`, odak döngüsü. **Güvenli varsayılan:**
  odak "Değişiklikleri iptal et" butonundadır (kazara kaydetme olmaz).
- Diyalog overlay'i dış katmana sızmaz (`stopPropagation`) — çift tetiklenme düzeltildi.

### B. Odak döngüsü (focus trap)

- `hooks/useFocusTrap.ts` (yeni): `FOCUSABLE_SELECTOR` · `focusableElements()` ·
  `cycleFocus()` · `useFocusTrap()`.
- Modal açılışında **aktif sekme düğmesine** odaklanır (`data-autofocus`),
  kapanışta modal öncesi öğeye odak döner.
- `Tab`/`Shift+Tab` modal içinde döngüde kalır.
- **Tasarım kararı:** döngü native `addEventListener` değil **React `onKeyDown`**
  üzerinden sürülür — böylece iç içe diyaloglar `stopPropagation` ile üstteki
  Escape/Tab işleyicisini iptal edebilir.

### C. Sekme klavye navigasyonu + state korunumu

- `role="tablist"` + roving `tabindex` + `aria-selected` / `aria-controls` /
  `aria-labelledby` bağlantıları. `↑↓ ←→ Home End` ile sekme değişimi (odak da taşınır).
- Saf fonksiyon: `SettingsModal/types.ts` → `nextTabIndex()` (test edilebilir).
- **Sekme state korunumu:** ziyaret edilen sekmeler mount'ta kalır, `hidden` ile
  gizlenir (`visited` dizisi + `TabPanel` sarmalayıcısı) → Modeller sekmesindeki
  arama metni / süzgeç ve MCP keşif sonuçları sekme değiştirince **kaybolmaz**.
- `styles/global.css` → `[hidden] { display: none !important; }` (author `display`
  kuralları `hidden`'ı ezebilir).
- Sekme değişince içerik kaydırması başa döner.
- **Davranış değişikliği:** modal açılışında sekme artık `providers`'a **sıfırlanmaz** —
  son kullanılan sekmede açılır (odak tutarlılığı + "kaldığın yerden devam et").

### D. Ölçü ve görsel

- Modal 880 → **960px**, `max-height` 86vh → **88vh**.
- Başlığa **X kapatma butonu** (`.head-right` sarmalayıcısı — "kaydedilmemiş" rozeti
  artık `margin-left:auto` taşımıyor).
- `styles/settings.css` → onay kutusu stilleri (`.confirm*`), `.tab-panel`, `.modal-close`.

### E. i18n

- 4 yeni anahtar **5 dilde** eklendi: `settings.discard.title` ·
  `settings.discard.message` · `settings.discard.save` · `settings.discard.discard`.

### F. Test & doğrulama

- `components/SettingsModal/tabs.test.ts` (yeni, 10 test): `nextTabIndex`
  (döngü / Home / End / geçersiz tuş), `mergeVisited`, `TABS` bütünlüğü.
- `npm run test` → **61 dosya / 449 test geçti** (öncesi 60 / 439).
- `npm run build` (tsc --noEmit + vite build) → temiz.
- **Playwright + Firefox ile uçtan uca doğrulama:**
  dirty rozeti görünür · `Escape` onay kutusunu açar · "Değişiklikleri iptal et"
  modalı kapatır · Modeller arama metni sekme değiştirince korunur · ok tuşu sekmeyi
  değiştirir ve odağı taşır · 40 ardışık `Tab` sonrası odak modal içinde kalır ·
  konsol hatası yok.

---

## 2026-10-21 — Faz 13 · Ayarlar Sekme Yeniden Yapılandırması (Faz 2)

> Kullanıcı kararı: **7 sekme + iç alt sekmeler**. "Modeller" sekmesi önceden 6 ayrı
> işi tek sayfada barındırıyordu; işler bölündü. Aynı kayıtta: çift tanım
> (`clockFormat`/`contrast`) tek yere toplandı, ölü UI kaldırıldı, yeni
> `showTimestamps` ayarı eklendi.

### A. Sekme yapısı (6 → 7)

| # | Sekme | İkon | Not |
|---|---|---|---|
| 1 | Sağlayıcılar | key | değişmedi |
| 2 | Modeller | cpu | **3 alt sekme**: Liste │ Katalog & keşif │ Elle ekle |
| 3 | **Parametreler** | sliders | **yeni sekme** — 2 alt sekme: Model parametreleri │ Fiyatlar |
| 4 | Sohbet | message | görünüm bloğu çıkarıldı |
| 5 | **Görünüm & Dil** | globe | `LangTab` → `AppearanceTab` (yeniden adlandırıldı + genişletildi) |
| 6 | MCP | activity | değişmedi |
| 7 | Hakkında | info | değişmedi |

- `types.ts` → `TabId` genişletildi (`params`, `appearance` eklendi; `lang` kaldırıldı).
- `icons.tsx` → yeni **`sliders`** ikonu (16px ızgara, 1.5 stroke, `currentColor`).

### B. Alt sekmeler

- `components/Segmented.tsx` (yeni): segment kontrolü — `role="tablist"`,
  roving `tabindex`, **aynı klavye kuralı** (↑↓ ←→ Home End).
- `lib/tabNav.ts` (yeni): `nextTabIndex()` — tek kaynak (hem sekme rayı hem
  segmented kullanır; `SettingsModal/types.ts` re-export eder).
- Alt sekme panelleri de mount'ta kalır → **alt sekme state'i de korunur**.

### C. İçerik düzenlemesi

- **Varsayılan model seçimi** tablonun üstüne taşındı (önce altta idi).
- **Model tablosu** artık **görünür ad + id** gösteriyor (önce yalnız id).
- **Fiyat tablosu**: sütun başlıkları (girdi/çıktı/cache) + **kendi arama/süzgeci**
  + "N / M model gösteriliyor" sayacı (eski 120 satır kırpma yerine).
- **Elle model ekleme** artık tam: id · **görünür ad** · sağlayıcı · **bağlam penceresi** ·
  **azami çıktı** · yetenekler (SVG ikonlu) — ölü i18n anahtarları kullanıma alındı.
- **Katalog rozetleri** emoji (`🛠👁🧠`) yerine **SVG ikon** (memorybank kuralı 27 ihlali giderildi).
- **Çift tanım kaldırıldı:** `clockFormat` + `contrast` artık **yalnızca** "Görünüm & Dil" sekmesinde.
- **Ölü UI kaldırıldı:** "Sayı biçimi" bölümündeki iki `disabled` buton → tek satır not.
- **Yinelenen aç/kapa listesi** kaldırıldı (tablo zaten anahtar içeriyor).
- **Yeni ayar `showTimestamps`:** terminalde mesaj saati göster/gizle.
  `store/settings.ts` (varsayılan `true`) + `partialize`'ın **iki dalı** da güncellendi
  (aksi halde Tauri'de sıfırlanırdı) + `Terminal.tsx` (`toViewLine` + extras log satırları).

### D. Ortak model listesi mantığı

- `SettingsModal/modelList.ts` (yeni): `keyedProviders` · `modelView` · `filterModels`.
  Modeller · Parametreler · Sohbet sekmeleri artık **aynı** görünürlük kuralını
  kullanıyor (anahtarı olmayan sağlayıcı gizli, `ollama` hariç).

### E. i18n

- **Yeni anahtar:** 36 adet (`settings.tab.params`, `settings.models.sub.*`,
  `settings.params.*`, `settings.appearance.*`, `settings.chat.answerSection` …) — 5 dilde.
- **Yeniden adlandırma:** `settings.models.params.*` → `settings.params.*` ·
  `settings.models.fallback*` / `price*` → `settings.params.*` ·
  `settings.lang.*` + `settings.chat.*` (görünüm bloğu) → `settings.appearance.*` ·
  `settings.tab.lang` → `settings.tab.appearance`.
- **Silinen anahtar:** 12 adet (yinelenen aç/kapa listesi, kırpma notları, ölü
  `settings.models.params`, `settings.chat.viewSection`, `settings.lang.accessibility` …).
- **Çakışma düzeltmesi:** `settings.lang.clock24` ve `settings.chat.clock24` aynı
  yeni anahtara taşınıyordu → yinelenen girişler temizlendi (ilk occurrence korundu).
- `{count}` taşıyan yeni anahtar (`settings.chat.systemPromptCount`) İngilizcede
  **çoğul nesnesi** — i18n sözleşmesi gereği (5 dilde).

### F. Test & doğrulama

- `SettingsModal/modelList.test.ts` (yeni, 14 test): `keyedProviders` (yazılan/ipucu/
  silinmiş/ollama) · `modelView` (gizleme/kilit listesi/ollama istisnası) ·
  `filterModels` (arama/süzgeç/birlikte).
- `npm run test` → **62 dosya / 463 test geçti** (Faz 1'den sonra 61 / 449).
- `npm run build` (tsc --noEmit + vite build) → temiz.
- **Playwright + Firefox uçtan uca:** 7 sekme doğru sırada · Modeller'de 3 alt sekme ·
  Parametreler'de 2 alt sekme · Modeller arama metni sekme değiştirince korunuyor ·
  konsol hatası yok.
- README'deki bayat ayar yolları güncellendi (⚙ Ayarlar → **Görünüm & Dil**,
  ⚙ Ayarlar → Modeller → **Katalog & keşif**).

---

## 2026-10-21 — Çoklu Dil (i18n): TR / EN / DE / FR / ES

> Kullanıcı talebi: uygulamaya çoklu dil seçeneği. Kararlar: 5 dil, kapsam =
> "UI + terminal mesajları", modele giden tool açıklamaları İngilizce sabit,
> **sıfır bağımlılık** (elle yazılmış motor). Sürüm değişmedi (`0.1.0`).

### A. Motor (`src/lib/i18n/`) — sıfır runtime bağımlılığı

- `types.ts` — `Locale` (`tr|en|de|fr|es`), `LanguageSetting` (`'auto' | Locale`),
  `Message` (`string | PluralForms`), `TranslateParams`, `LOCALE_META`.
- `format.ts` — `interpolate()` (`{ad}` yer tutucu) + `selectForm()`
  (`Intl.PluralRules` ile de/fr/es çoğul seçimi).
- `core.ts` — `t()` · `makeT()` · `translate()` · `setLocale()` · `getLocale()` ·
  `detectLocale()` · `resolveLocale()`. **Store bağımsızdır** (döngüsel import yok).
- `hook.ts` — `useT()`: store'daki dile reaktif bağlı (`useSettingsStore` aboneliği).
- `locales/` — `tr.ts` **kaynak gerçek** (`as const` → `TranslationKey` türü buradan
  türer) + `en/de/fr/es.ts` (`Record<TranslationKey, Message>` → eksik/fazla anahtar
  TS hatası verir).
- **Fallback zinciri:** aktif dil → İngilizce → Türkçe → anahtarın kendisi.

### B. Çeviri sınırı

- ✅ Çevrilen: tüm bileşen metinleri (`title`/`aria-label`/`placeholder` dahil),
  ayarlar modalı (6 sekme), slash komut çıktıları, `formatProviderError`,
  ajan tool/onay/görev kartları, `policy.ts` red gerekçeleri, `engine/tools/*`
  hata metinleri, markdown export başlıkları, oturum varsayılan adı.
- 🔒 **İngilizce sabit:** `engine/toolspec.ts` tool + parametre açıklamaları
  (modele gider, kullanıcıya gösterilmez — model performansı ve araç çağrı
  tutarlılığı için). Önceden Türkçeydi; artık İngilizce.
- 🔒 Türkçe kalan: Rust backend hataları (`fs.rs`/`exec.rs`/`keystore.rs`),
  `engine/skills.ts` prompt'u, agent system prompt'u, log kayıtları.

### C. Entegrasyon

- `store/settings.ts` → `language: LanguageSetting` (varsayılan `'auto'`) +
  `setLanguage()`. `partialize`'ın **iki dalına** da eklendi (Tauri dalı alanları
  açık listeliyor — eklenmezse dil Tauri'de sıfırlanırdı).
- `App.tsx` → `useEffect(() => setLocale(resolveLocale(language)), [language])`:
  modül geneli locale + `<html lang>` senkronu.
- `SettingsModal/LangTab.tsx` → dil seçimi **aktif** (önceden `disabled`, sadece TR).
- `SettingsModal/types.ts` → `TABS` artık `labelKey` taşır (statik `label` yerine);
  `Draft.language` eklendi. Ölü `TEST_CONN_LABEL` kaldırıldı.
- `lib/commands.ts` → `HELP_LINES` sabiti yerine `helpLines()` fonksiyonu
  (dil değişince yeniden üretilir).

### D. Testler

- `lib/i18n/i18n.test.ts` (24) — anahtar bütünlüğü (5 dil), interpolasyon, çoğul,
  fallback, locale çözümleme.
- `lib/i18n/integration.test.ts` (9) — store entegrasyonu, `<html lang>` senkronu,
  modül geneli locale.
- **Çoğul denetimi:** `{count}` taşıyan her anahtar İngilizcede **çoğul nesnesi**
  olmak zorunda (düz metin "1 days ago" gibi hatalar üretirdi). Test bunu zorlar.
  23 sayaç anahtarı 5 dilde çoğul biçimine çevrildi.
- **Mevcut testler kırılmadı:** `t()` varsayılan locale'i `tr` → Türkçe çıktı
  birebir aynı (`commands.test.ts`, `pricing.test.ts`, `policy.test.ts` dahil).

### E. Doğrulama

| Kontrol | Sonuç |
|---|---|
| `npx tsc --noEmit` | ✅ 0 hata |
| `npm test` | ✅ **60 dosya / 439 test** yeşil (400 → 439) |
| `npm run build` | ✅ yeşil · CSS 45.2 kB (gzip 8.7) · JS 573 kB (gzip 169) |
| Tarayıcı (headless Firefox) | ✅ TR/EN/DE/FR/ES render; **kalıcı ayar** (`localStorage` → store → `useT`) doğrulandı; ayarlar modalı 6 sekme + dil sekmesi doğrulandı |
| Rust | ⚪ etkilenmedi (`cargo test --lib` → 57 test yeşil) |

### F. Notlar

- `package.json` dependencies **değişmedi** (i18n motoru elle yazıldı).
- `CONTRIBUTING.md` "UI metinleri Türkçe" kuralı → i18n kuralıyla değiştirildi.
- `README.md`'ye "Çoklu dil (i18n)" bölümü eklendi.
- Ayar modalındaki dil değişimi **Kaydet** ile uygulanır (taslak/iptal mantığı
  korunur) — yeniden başlatma gerekmez.

---

## 2026-10-19 — Görsel Yeniden Tasarım: Tamamlanma (sınıf standardizasyonu + inline style temizliği)

İlk yeniden tasarım commit'inde (`b33dad6`) 5 eski CSS sınıf adı CSS'ten düşürülmüş,
bileşenlerde ise bırakılmıştı. Bu turda kapatıldı.

### K1 — Kopuk sınıflar (31 element)

- `.field-input` (24) → `.input`; `.field-input field-area` (3) → `.input input-area`.
  Etkilenen: Ayarlar → Sağlayıcılar ("Özel taban URL" + "Özel sağlayıcılar" kartları),
  Modeller ("Yedek model", "Fiyat tablosu" = 18 sayı girişi, "Model parametreleri",
  "Elle model ekle"), MCP (sunucu kartları). Bu alanlar tarayıcı varsayılanı **beyaz**
  görünüyordu → yeni temada kırık.
- `.warn-text` (2) → InputBar uyarı metni artık `--col-warn`.
- `.head-icon` (1) → Ayarlar başlığı dişl ikonu artık `--accent`.
- `.sidebar-empty` (1) → Sidebar boş durum metni artık `--text-tertiary` + ortalı.
- `.model-group` (5) → Titlebar sağlayıcı grubu sarmalayıcısı.

### K2 — Inline style temizliği

- **70 `style={{...}}` → 0.** `styles/utilities.css` yardımcı sınıfları:
  `.mt-1/2/3 .mb-1/2/3/4 .my-1 .m-0 .flex-1 .flex-2 .gap-1 .hidden .btn-reset
  .input-area-lg .input-area-md .about-*`.
- Yardımcı sınıflarda **renk/yazı tipi yoktur** — yalnız boşluk/flex/görünürlük.
  Boşluklar `--sp-*` token'ından türetilir.

### K3 — Native form kontrolü

- `input[type=checkbox|radio]` → `accent-color: var(--accent)` (varsayılan mavi kutu
  temayla çelişiyordu).
- `input[type=number]` → artı/eksi okları gizlendi (koyu temada okunmuyordu).

### Doğrulama

| Kontrol | Sonuç |
|---|---|
| `npx tsc --noEmit` | ✅ 0 hata |
| `npm run build` | ✅ yeşil · CSS 44.7 kB (gzip 8.6) · JS 401 kB (gzip 124) |
| `npm run test` | ✅ 58 dosya / 400 test |
| Sınıf denetimi (kullanılan ⊆ tanımlı) | ✅ boşluk kalmadı (`.msg-` hariç — şablon ifade) |
| Tarayıcı | ✅ Sağlayıcılar (özel taban URL) · Modeller (fiyat tablosu) · MCP (sunucu kartı) · Özel sağlayıcı kartı — hepsi yeni temada |

## 2026-10-19 — Görsel Yeniden Tasarım (Faz G1–G8)

**Kapsam:** Terminal DNA'sı korunarak modern bir ürün arayüzü. Prototip ve faz planı:
`~/.opencode/plan/macrocode-gorsel-yeniden-tasarim.md` · `prototype/index.html`

### G1 — Tasarım temeli

- **Yeni token sistemi** (`styles/global.css`): yüzey rampası (`--bg-sunken` … `--bg-inset`),
  WCAG AA metin paleti (`--text-primary` 16.1:1 / `--text-secondary` 9.1:1 /
  `--text-tertiary` 4.9:1), gölge ölçeği, 4px boşluk ölçeği, hareket token'ları.
- **Kontrast düzeltmesi**: `--dim` (#444, 2.1:1) ve `--muted` (#666, 3.3:1) kullanımdan
  kaldırıldı → 10–11px meta/başlıklar okunur hale geldi.
- **Aksan markaya bağlandı**: `#00e5a0` → **`#00E676`** (logo ile birebir aynı, 11.7:1).
  Önceden 11°'lik ton kayması vardı.
- **Yüksek kontrast modu** (`styles/high-contrast.css` + `html[data-contrast]`).
- **SVG ikon seti** (`components/icons.tsx`, 36 ikon) — emoji tamamen kaldırıldı.
- `styles/terminal.css` (612 satır) → 6 dosyaya bölündü: `global` · `high-contrast` ·
  `shell` · `message` · `markdown` · `agent` · `settings`.

### G2 — Kabuk

- **Titlebar** 32→40px: sol hizalı kimlik kümesi (logo + MacroCode + oturum), workspace
  rozeti, **görünür ad** gösteren model rozeti (pill), platforma özel pencere düğmeleri
  (macOS traffic light / Windows-Linux kare glif), klavye gezinmeli model dropdown'u.
- **Sidebar** 200→240px, **sürüklenebilir** (180–420px), 56px ikona daraltma,
  zaman grupları (Bugün/Dün/Bu Hafta/Daha Eski), ikonlu footer.
- **Durum çubuğu (YENİ, 24px)**: sağlayıcı + bağlantı noktası · model · bağlam ölçer
  (12.4k/1M) · ↑↓ token · maliyet · **bekleyen onay rozeti** (nabız) · onay modu ·
  workspace · MCP sayısı. Tüm veri zaten mevcuttu; yalnız gösterildi.
- **Karşılama ekranı**: boot `///` satırları kaldırıldı → logo + "MacroCode".

### G3 — Mesaj yüzeyi

- **3 kolonlu grid** (gutter 22px / içerik / meta 112px) — zaman damgaları hizalı.
- Kullanıcı mesajı **kart**; AI mesajı **sol ray** (akış "belge" hissi korunur).
- `sys/err/warn` artık log satırı; `/// · ✗ · !` işaretleri içerikten gutter'a taşındı
  (çift işaret sorunu giderildi).
- Reasoning `<details>` bloğu, 3 noktalı düşünüyor göstergesi, glow'lu streaming caret,
  hover'da kopyala eylemi.
- `MessageLine` `React.memo` ile sarmalandı → tamamlanmış mesajlar yeniden render edilmiyor.

### G4 — Markdown + sözdizimi renklendirme

- **Blok parser**: başlık, sırasız/sıralı + iç içe liste, görev listesi, alıntı, yatay
  çizgi, **GFM tablo**, kod bloğu, paragraf.
- **Satır içi**: `` `kod` `` `**kalın**` `*italik*` `~~çizili~~` `[bağlantı](url)` `![görsel](url)`.
- **XSS**: `innerHTML` hâlâ YOK. Bağlantılarda şema allowlist (`http/https/mailto`),
  görsellerde CSP uyumlu gömme (uzak URL → bağlantı).
- **Sözdizimi renklendirme** (`lib/highlight.ts`): 12 dil ailesi, **bağımlılıksız**
  (shiki/prism/hljs yok — proje kuralı). Kod bloğunda satır numarası + dil etiketi + kopyala.
- Test: `lib/markdown.test.ts` (25) + `lib/highlight.test.ts` (3) — **372 → 400 test**.

### G5 — Agent arayüzü

- **Yapılandırılmış araç olayları**: `ExtraLine.tool` alanı eklendi; `useAgent` çağrı +
  sonucu id ile eşleştirir → tek kartta birleşir. Kart: ikon, ad, argüman önizlemesi,
  süre, durum (✓/⟳/✗), genişletilebilir çıktı.
- **Onay kartı**: tam komut (kırpılmadan), uyarı kutusu, Onayla/Reddet (Enter/Esc),
  **"bu komutu her zaman çalıştır"** kutusu → `customAllowList`'e yazar (yalnız `exec`).
- **Görev paneli**: checklist kartı (aktif görev vurgulu, tamamlananlar üstü çizili).
- Status bar'da bekleyen onay rozeti + tıklayınca onay kartına kaydırma.

### G6 — Ayarlar modalı

- 640→**880px**; ikonlu sekme rayı + sekme arama; sticky alt bar
  ("kaydedilmemiş değişiklikler" + Vazgeç/Kaydet).
- **Sağlayıcılar**: 2 kolon kart ızgarası, durum noktası (bağlı/anahtar yok/bağlanamadı),
  maskeli anahtar + göz ikonu.
- **Modeller**: arama yapılabilir `ModelPicker` (`datalist` — 500+ modelde `<select>`
  kullanılamaz durumdaydı) + **tablo** (yetenek ikonları, bağlam, fiyat, aç/kapat anahtarı).
- **Sohbet**: Görünüm / Davranış / Araçlar grupları; yeni ayarlar: yüksek kontrast,
  arayüz fontu, saat biçimi.
- **Dil ve bölge** ve **Hakkında** sekmeleri artık yer tutucu değil (içerik dolu).

### G7 — Marka

- Logo `m<` monogramında **chevron büyütüldü** (`M430 165 L340 270 L430 375`) ve optik
  merkez düzeltildi (`translate(-4,-14)`) → küçük boyutta "mc" okunması giderildi.
- `macrocode-logo.svg` (kaynak), `public/macrocode-logo.svg` (favicon) yenilendi;
  `32x32.png`, `128x128.png`, `icon.ico` (16/32/48/256), `icon.icns` (ic07–ic10) yeniden üretildi.

### G8 — Erişilebilirlik

- **Input odak halkası** eklendi (eskiden `outline:none` → odak görünmezdi).
- Model dropdown'unda klavye navigasyonu (↑↓ Home End Enter Esc) + `aria-selected`.
- Tüm etkileşimli öğelerde görünür `:focus-visible` (2px accent).
- `prefers-reduced-motion` tüm yeni animasyonları kapatır.
- Yüksek kontrast modu + `prefers-contrast: more` desteği.

### Doğrulama

| Komut | Sonuç | Not |
|---|---|---|
| `npx tsc --noEmit` | ✅ 0 hata | |
| `npm run build` | ✅ yeşil | CSS 43.7 kB (gzip 8.3 kB) · JS 402 kB (gzip 124 kB) |
| `npm run test` | ✅ 58 dosya / 400 test | 372 → 400 (+28 markdown/highlight) |
| Tarayıcı (Playwright/Firefox) | ✅ hatasız | karşılama · sohbet · markdown · kod bloğu · tablo · görev listesi · tool kartı · onay kartı · ayarlar (6 sekme) · yüksek kontrast · 800px |

## 2026-10-19 — Faz 12: Koruma (git + MIT) + Motor (model, compaction, auto-read, ajan devamı)

> UI dosyalarına dokunmadan yapılan motor işi + eşzamanlı çalışma güvenlik ağı.
> Sürüm değişmedi (`0.1.0`).

- **A.1 Git güvenlik ağı:** `git init` (`main` dalı) + ilk commit `1cf588d` (168 dosya).
  11 fazın emeği artık **tek kopyada** değil; eşzamanlı değişiklikler `git diff` ile
  görünür, `git checkout`/`stash` ile geri alınabilir. Kimlik repo-yerel
  (`MacroCode Dev <dev@macrocode.local>` — global config'de kimlik yok).
- **A.2 `.gitignore`:** `*.log`, `.idea/`, `.vscode/`, `*.db*`, `tmp/`, `*.bak` eklendi.
- **A.3 `LICENSE`:** MIT eklendi (README "MIT" diyordu, dosya yoktu).
- **B.1 Model registry (istenen liste):** `docs/MODELS.md` sonundaki liste eklendi —
  Anthropic: `claude-opus-5`, `claude-sonnet-5`, `claude-fable-5`, `claude-mythos-5`,
  `claude-opus-4-8`, `claude-opus-4-7` · OpenAI: `gpt-5.6{,-sol,-terra,-luna}` ·
  DeepSeek: `deepseek-flash` (V4.1), `deepseek-v4-flash`, `deepseek-v4-pro` ·
  Google: `gemini-2.5-flash-image` / `gemini-3-pro-image` / `gemini-3.1-flash-image`
  (Nano Banana / Pro / NB2). **Model id'leri ve limit/fiyat bilgileri models.dev
  gerçek verisinden alındı** (tahmin edilmedi). `claude-mythos-5` models.dev'de yok →
  yerleşik limitlerle eklendi. Nano Banana ailesi görsel çıktı üretir (🛠 kapalı, not düşüldü).
  **Çekirdek model: 27 → 43.**
- **B.2 Compaction kalıcılığı:** özet artık `Session.compaction` alanında saklanıyor →
  restart sonrası bağlam yeniden kurulmuyor, **tekrar özetleme (LLM çağrısı) yapılmıyor**.
  `compactionMemo.ts`: `memoToPersisted` / `memoFromPersisted` / `resolveMemo`.
  `store/session.ts`: `setCompaction` (+ `clearSession` özeti de düşürür).
  JSON yedekle birlikte taşınır (`normalizeSession`).
- **B.3 `auto-read` = gerçek salt-okunur mod:** önceden `manual` ile aynıydı (anlamsız);
  artık **yazma araçları ve `exec` reddedilir** (onay istenmez). O6 korunur.
- **B.4 `run_state` (Faz 1'in açık kalan %10'u):** onay beklerken agent durumu
  (`pending_approvals.run_state`) JSON olarak yazılır; boot'ta `restorePendingRuns()`
  ile geri yüklenir → bekleyen iş **kaldığı yerden sürülür** (eskiden "yeniden
  başlatılamadı"). `useAgent` içinde ortak olay işleyicisi (`makeRunEventHandler`)
  yeni tur ile geri yüklenen tur arasında paylaşıldı.
- **Doğrulama:** `npx tsc --noEmit` temiz · `npx vitest run` → **372 test / 56 dosya yeşil**
  (yeni: `compactionPersist.test.ts` 5, `agentRestore.test.ts` 4, policy auto-read testi) ·
  `cargo test --lib` 49 yeşil · `cargo fmt --check` + `clippy -D warnings` temiz ·
  `npm run build` temiz · `bash scripts/smoke-test.sh` BAŞARILI (uygulama boot + DB yazımı).

---

## 2026-10-19 — Faz 11: Prompt Cache (Maliyet)

> Token sayacı ve fiyatlandırma tarafı hazırdı, ancak **istek tarafı** eksikti:
> hiçbir yerde `cache_control` gönderilmiyordu → önbellek hiç dolmuyor,
> `cacheRead` her zaman 0 kalıyordu. Sürüm değişmedi (`0.1.0`).

- **Anthropic:** sistem bloğu + son kullanıcı/tool bloğu `cache_control: {type:'ephemeral'}`.
  - **Kritik koşul:** Anthropic, önek < 1024 token (Haiku 2048) ise `cache_control`'ı
    **reddeder** (400). Bu yüzden işaret yalnızca tahmin edilen önek eşik + 160 token
    güvenlik payını aştığında konur (`promptCache.ts` → `cacheableBySize`).
  - Rust proxy yolu ve fetch yolu aynı gövdeyi kullanır (`buildAnthropicMessages`).
- **OpenAI-uyumlu:** oturuma bağlı `prompt_cache_key` (FNV-1a hash, ≤ 64 karakter).
- **Ayar:** `cachePrompts` (varsayılan **açık**) — ⚙ ayarlar → Sohbet. Kapalıyken
  sağlayıcı tarafında hiçbir önek saklanmaz (gizlilik tercihi).
- **Görünürlük:** `/tokens` → `önbellek: 12.4k okuma · 3.1k yazma` (önbelleğin
  gerçekten çalıştığı görülür).
- **Değerlendirilip yapılmayanlar (gerekçeli):** `tauri::test` mock testi (ACL mock
  runtime'da uygulanmıyor; gerçek smoke testi daha güçlü kanıt) · `proxy_fetch` host
  allowlist'i (WebView zaten güven sınırı; metadata reddi asıl riski kapatıyor).
- **Doğrulama:** `npx tsc --noEmit` temiz · `npx vitest run` → **347 test / 53 dosya yeşil**
  (yeni: `promptCache.test.ts` 10 + `promptCacheRequest.test.ts` 5 — istek gövdesi uçtan uca)
  · `cargo test --lib` 49 yeşil · `clippy -D warnings` ve `cargo fmt` temiz ·
  `bash scripts/smoke-test.sh` BAŞARILI.

---

## 2026-10-19 — Faz 10: Sertleştirme (O2/D1/D2 + CI + Gözlemlenebilirlik)

> 2026-10-18 güvenlik denetim raporundaki açıklar kapatıldı; CI sıkılaştırıldı;
> log kanalı eklendi. Sürüm değişmedi (`0.1.0`).

- **O2 — `proxy_fetch` SSRF serbestliği (kapandı):** istek yüzeyi daraltıldı —
  yalnızca http/https; URL'de kimlik bilgisi reddi; **link-local/metadata IP'leri
  engellendi** (169.254.0.0/16, fe80::/10, 0.0.0.0/8, 100.64.0.0/10 — alan adı
  **çözülerek** denetleniyor; LAN `192.168.x`/`10.x` ve `localhost` **serbest**,
  Ollama'nın meşru kullanımı korunuyor); metot kısıtı (GET/POST/PUT/PATCH/DELETE/
  HEAD/OPTIONS); başlık kısıtı (`host`, `connection`, `transfer-encoding`,
  `content-length`, `upgrade`, `proxy-authorization` gönderilmiyor); **120 sn timeout**
  (istek sonsuza kadar asılı kalabiliyordu); **32 MB yanıt sınırı** (sonsuz akış koruması).
- **D1 — `keys.json` izinleri (kapandı):** `set_api_key`/`delete_api_key` sonrası dosya
  Unix'te `0600` → diğer yerel kullanıcılar anahtarları okuyamaz.
- **D2 (3 bulgu) — tutarlılık:**
  - *Stale `/apply`*: yama üretildiği workspace kökünü taşıyor (`PendingPatch.root`);
    `/root` değişmişse yama **reddediliyor** (eskiden aynı göreli yol yeni kökte
    başka bir dosyayı ezebiliyordu).
  - *Rust `read_file` uzantı blokajı*: `.pem/.key/.p12/.pfx/.db/.sqlite` artık **tüm**
    fs araçlarında kapalı (`resolve_rooted`), yalnızca walk/glob'da değil.
  - *Blok listesi kopyaları*: `policy.ts` / `fs.rs` / `context.ts` → **tek kaynak**
    `src/lib/engine/blocks.json` (TS import, Rust `include_str!`); sözleşme testi
    ikisinin de aynı dosyayı kullandığını doğrular.
- **CI sıkılaştırma:** `cargo clippy --lib -- -D warnings` eklendi — **15 mevcut clippy
  uyarısı** temizlendi (10'u `cargo clippy --fix`, 5'i elle: doc listesi girintisi,
  `&PathBuf`→`&Path`, özyinelemede kullanılmayan parametre, boş satır).
- **Gerçek runtime testi:** `scripts/smoke-test.sh` — uygulamayı derler, **veritabanını
  yedekler** (veri yok edilmez), uygulamayı çalıştırır, **veritabanına yazıldığını**
  doğrular (3 tablo + ≥2 satır), yedeği geri yükler. CI'da ayrı `smoke` işi
  (xvfb + Tauri sistem bağımlılıkları).
- **Gözlemlenebilirlik:** yeni `src/lib/logger.ts` — halka arabellek (son 200 kayıt) +
  WebView konsoluna yazma + **redaksiyon** (anahtar/token/JWT alan ve değer kalıpları
  loglanmaz). Bağlandığı yerler: `stream.start/done/error`, `agent.run.start/done/error`,
  `db.open.failed`. Terminalde `/log [n]` komutu.
- **Doğrulama:** `npx tsc --noEmit` temiz · `npx vitest run` → **347 test / 53 dosya yeşil**
  (yeni: `logger.test.ts`, `patchRoot.test.ts`, `tauri-config.test.ts` blok-kaynak testleri) ·
  `cargo test --lib` → **49 test yeşil** (yeni: proxy O2, fs D2b/D2c) ·
  `cargo clippy -- -D warnings` temiz · `cargo fmt --check` temiz ·
  `bash scripts/smoke-test.sh` → BAŞARILI (uygulama boot etti, DB'ye 2 satır yazıldı).

---

## 2026-10-19 — Faz 9: Bağlam (Repo Haritası + Kalıcı Hafıza) + Risk Kapama

> Agent bir workspace'e girerken projenin ne olduğunu bilmiyordu; her şeyi tool
> çağrılarıyla keşfetmek zorundaydı (`buildContext`/`prioritizeFiles` yazılmış ama
> bağlanmamıştı). Sürüm değişmedi (`0.1.0`).

## Risk kapama (Faz 8'den devralan konular)

1. **CI kırmızıydı — giderildi.** `cargo fmt --check` 6 ihlal veriyordu: 5'i
   `fs.rs`'te (K1 güvenlik düzeltmesinden, bu oturumdan **önce**) + 1'i `exec.rs`'te
   (bu oturumda eklenen test helper'ı). `cargo fmt` ile 6'sı da düzeltildi.
   → CI adımları (`tsc` + `vitest` + `build` + `cargo fmt --check` + `cargo test`) artık yeşil.
2. **B2 — `auto-edit` modunda yazma yapılmıyordu — giderildi.** `propose_patch`/`edit_file`
   yalnızca pending patch üretir; asıl yazma `applyPendingPatch` ile **sadece onay
   akışında** (`resolve()`) oluyordu. `/approval` ile `auto-edit` erişilebilir olunca
   agent "yazdım" diyordu ama dosya değişmiyordu. Artık onaysız yazma yolunda üretilen
   pending patch hemen uygulanıyor. Koruma: `src/lib/engine/autoEdit.test.ts`.
3. **B3 — compaction hafızası kesimi id tabanlı.** Zaman damgası kesiminde "aynı
   milisaniyede oluşan mesaj" sonraki turda kaybolabiliyordu → `coveredIds` ile kesim.

## Faz 9 — Bağlam

- **Rust (yeni komutlar):** `list_tree(root, max)` → workspace'teki dosyaların **göreli**
  yolları (mevcut `walk` filtresi: bloklu dizinler/secret/256KB üstü elenir) ·
  `memory_read(root)` / `memory_append(root, text)` → `.macrocode/context.md` kalıcı not
  (yol sabit → traversal yok; 64KB sınır).
- **TS (yeni modül):** `engine/repoContext.ts` → `buildRepoContext()`:
  - **harita**: `prioritizeFiles` sırasıyla dosya listesi, modelin context penceresine
    göre ölçekli (pencere × %2, tavan 8k karakter),
  - **anahtar dosyalar**: `AGENTS.md` / `CLAUDE.md` / `README.md` (başına 2k karakter),
  - **kalıcı notlar**: son 4k karakter.
  Önbellek: aynı workspace + aynı dosya imzası → yeniden hazırlanmaz.
- **Bağlanma:** `useAgent` system prompt'una `[proje]` / `[proje:<dosya>]` / `[notlar]`
  blokları ekleniyor — agent ilk turda README/AGENTS.md'yi biliyor.
- **Komutlar:** `/note <not>` (kalıcı not ekler) · `/context` (agent'ın bildiklerini gösterir).
- **Doğrulama:** `npx tsc --noEmit` temiz · `npx vitest run` → **318 test / 49 dosya yeşil**
  (yeni: `autoEdit.test.ts`, `repoContext.test.ts`, `compactionMemo.test.ts` genişletildi) ·
  `cargo test --lib` → **44 test yeşil** (2 yeni: `list_tree`) · `npm run build` temiz ·
  `cargo fmt --check` temiz.
4. **Boot sonrası DB senkronizasyonu yoktu — giderildi.** Yazma yalnızca *state
   değişince* tetiklenen debounce persister ile yapılıyor; boot'ta state değişmediği
   için DB boş/eski kalıyordu → "SQLite > localStorage" önceliği bir kullanıcı mesajına
   kadar uygulanmıyordu. Artık boot sonrası mevcut durum bir kez DB'ye yansıtılıyor.
- **Gerçek uygulama boot testi (kesin kanıt):** `sessions.db` **silinerek** uygulama
  14 sn çalıştırıldı (panic/hata yok) → `~/.config/com.macrocode.app/sessions.db`
  içinde **2 satır** oluştu (session + meta). Bu, Faz 7 A1'in `sql:allow-execute`
  düzeltmesinin gerçek runtime'da çalıştığını kanıtlar (eskiden `sessions`/`audit_log`
  hiç yazılmıyordu).

---

## 2026-10-19 — Faz 7 Denetimi + Faz 8: Kalıntıların Bağlanması (L1–L8)

> Faz 7'de yazılan kod denetimden geçirildi; denetimde **iki gerçek hata** bulundu
> ve düzeltildi. Ardından yol haritasındaki "ölü kod / işlevsiz" kalıntılar bağlandı.
> Sürüm değişmedi (`0.1.0`).

## Denetimde bulunan hatalar (Faz 7 kodu)

1. **Agent isteğinde kullanıcı mesajı iki kez gönderiliyordu.** `useAgent` hem
   oturum geçmişinden (kullanıcı mesajı zaten eklenmişti) hem de `historyWithUser`
   ile aynı mesajı ikinci kez ekliyordu → model her istekte soruyu iki kez görüyordu.
   - **Düzeltme:** geçmiş kurulumu saf fonksiyona taşındı (`engine/agent.ts` →
     `buildAgentHistory(messages, assistantId)`), kullanıcı mesajı ikinci kez eklenmiyor.
   - **Koruma:** `src/lib/engine/agentHistory.test.ts` (yinelenen mesaj + tool çifti + ts/id).
2. **`rustFetch` abort sinyalini yok sayıyordu.** Proxy üzerindeki isteklerde çağıranın
   timeout'u işlemiyordu (MCP 15 sn sınırı dahil) → istek Rust tarafında asılı kalabiliyordu.
   - **Düzeltme:** `init.signal` → `proxy_abort` bağlandı, kuyruk AbortError ile kapanıyor.
   - **Koruma:** `src/lib/providers/rustFetchAbort.test.ts` (Tauri invoke mock'lu).
3. **Bağlantı her DB çağrısında yeniden açılıyordu** (agent döngüsünde her tool kararı
   `appendAudit` çağırıyor → her seferinde `Database.load` + 3 CREATE TABLE).
   - **Düzeltme:** `db.ts` bağlantı önbelleği; hata halinde önbellek düşürülür (yeniden denenir).
   - `appendAudit`/`readAuditLog` hataları artık `sqlError()` ile görünür.

## Faz 8 — Tamamlanmamış faz kalıntıları (L1–L8)

| # | İş | Yapılan |
|---|---|---|
| L1 | `subagent` aracı | 11. çekirdek tool; salt-okunur alt-agent (kendi bütçesi, `SUBAGENT_BLOCKED_TOOLS` ile yazma/özyineleme kapalı); alt-ajanın metni ana akışa ikinci kez akmıyor |
| L2 | `plan` → `todo` | Plan adımları `plan-N` görev id'leriyle türetiliyor (`deriveTodoState` + `planStepIds`); agent `todo complete plan-N` ile işaretliyor |
| L3 | `customAllowList` → Rust | `exec_cmd` `extra_allow` tablosunu kabul ediyor; TS + Rust tabloları **birleşik (OR)**; `rm` kuralları gevşemiyor. Özellik artık uçtan uca çalışıyor |
| L4 | Terminal'de görev listesi | Mesajların sonunda `[ ]`/`[x]` görev paneli + ilerleme sayacı |
| L5 | Skill'ler modele ulaşıyor | `skillsPrompt(listSkills()...)` agent system prompt'una ekleniyor |
| L6 | Araç çıktısı görünürlüğü | Başarılı araç çıktısı da terminale düşüyor (`▸ read_file: …`) |
| L7 | Onay modu erişilebilir | `/approval manual\|auto-read\|auto-edit` komutu; `auto-edit` seçilince uyarı satırı; `/root` çıktısında mod |
| L8 | Duplikasyon silindi | Legacy `runAgent` (~200 satır) kaldırıldı; tek döngü: `createAgentRun`. Alt-agent de buna geçti; testler `createAgentRun(...).step()`'e çevrildi |

- **Güvenlik notu (L3):** kullanıcı allowlist'i iki katmanlı kapının (TS karar + Rust savunma)
  **ikisine de** geçiyor; `rm` için özel kurallar (yalnız `-i`) hiçbir tabloda gevşemiyor.
- **Güvenlik notu (L7):** `auto-edit` modunda yazma onaysız; bloklu dizinler
  (`.git`, `node_modules`, …) Rust `resolve_rooted` + TS `isPathSafe` ile kapalı (Y1 düzeltmesi
  sonrası güvenli). `exec` her modda onaylı.
- **Doğrulama:** `npx tsc --noEmit` temiz · `npx vitest run` → **308 test / 47 dosya yeşil**
  (yeni: `agentHistory.test.ts`, `rustFetchAbort.test.ts`, `subagentTool.test.ts`,
  `todoPlan.test.ts` + policy/toolspec güncellemeleri) · `cargo test --lib` → **42 test yeşil**
  (3 yeni: kullanıcı allowlist'i) · `npm run build` (tsc + vite) temiz.

---

## 2026-10-19 — Faz 7: Doğruluk — Çalışmayan Yolların Düzeltilmesi (A1–A5)

> Yol haritasındaki ilk 6 fazın kodu büyük ölçüde yazılmıştı ama bir kısmı
> **fiilen çalışmıyordu**. Bu faz yeni özellik eklemedi; "yazılmış" ile
> "çalışıyor" arasındaki boşluğu kapattı. Sürüm değişmedi (`0.1.0`).

- **A1 (KRİTİK) — `sql:allow-execute` capability'si:**
  - **Bulgu:** `capabilities/default.json` yalnızca `sql:default` veriyordu; plugin'in
    `default` paketi `allow-execute`'u içermiyor. `db.execute()` sessizce başarısız
    oluyordu → `audit_log` hiç dolmuyordu, `pending_approvals` DB'ye yazılmıyordu,
    session'lar SQLite'a yazılmıyordu (kalıcılık localStorage'da kalıyordu).
  - **Düzeltme:** capability'ye `sql:allow-execute` eklendi. `db.ts` → `sqlError()`
    (hata artık yutulmuyor) + `openSql()` (paylaşılan bağlantı: db.ts + engine/approvals.ts).
    `App.tsx` boot'ta `! session veritabanı açılamadı: …` uyarısı gösteriyor.
  - **Koruma:** `src/lib/tauri-config.test.ts` (capability izinleri + Rust migration sözleşmesi).
- **A2 (KRİTİK) — Compaction özeti provider'a ulaşmıyordu:**
  - **Bulgu:** Özet `role: 'system'` üretiliyordu; Anthropic'in `buildAnthropicMessages`
    fonksiyonunda system dalı yoktu → özet sessizce düşüyordu (compaction fiilen ölüydü).
    Ollama'da system rolü mesaj dizisine karışıyordu.
  - **Düzeltme:** `common.ts` → `systemTextOf()` / `withoutSystemMessages()`; Anthropic,
    OpenAI-uyumlu ve Ollama sistem metnini istek gövdesinin `system` alanına taşıyor.
  - **Ek (Faz 2'yi canlı hale getirme):** `useAgent` geçmiş kesmesi `-40` → `-200`
    (sabit kesme bütçeyi aşmadığı için otomatik compaction hiç tetiklenmiyordu);
    `engine/compactionMemo.ts` ile özet hafızası (her tur yeniden özetleme yapılmıyor).
- **A3 — Agent cevabı parçalanıyordu:** Tool sonucu kalıcı katmana `role: 'system'`
  mesajı olarak yazıldığı için sonraki turdaki metin yeni bir assistant mesajına
  gidiyordu. `store/session.ts` → `appendToMessage(sessionId, messageId, delta)`;
  `useAgent` tüm yazımlarda `assistantId`'yi hedefliyor.
- **A4 — Çok turlu maliyet eksik hesaplanıyordu:** `mergeUsage` (max) turlar arasında da
  kullanılıyordu. `common.ts` → `sumUsage`; tur içi `mergeUsage`, tur arası `sumUsage`.
- **A5 — Uzak MCP sunucuları CSP'e takılıyordu:** `mcp/transports/http.ts` artık
  `fetchFor` (Rust `proxy_fetch` köprüsü) kullanıyor — uzak origin'ler için
  `connect-src` genişletmeye gerek kalmıyor.
- **Dokümantasyon:** `AI Çekirdek Yol Haritası.md` → Bölüm J sürüm politikası
  (sürüm sabit `0.1.0`), Bölüm K (Faz 7 kaydı), Bölüm L/M/N (Faz 8/9/10 planı).
  `ARCHITECTURE.md` → capability, provider sistem rolü kuralı, akış kontrolü ve kısıtlar güncellendi.
- **Doğrulama:** `npx tsc --noEmit` temiz · `npx vitest run` → **289 test / 43 dosya yeşil**
  (yeni: `tauri-config.test.ts`, `usage.test.ts`, `systemMessages.test.ts`,
  `compactionMemo.test.ts`, `session.test.ts` A3 testleri, `http.test.ts` A5 testleri) ·
  `npm run build` (tsc + vite) temiz · `cargo check` temiz (capability geçerli) ·
  `cargo test --lib` 39 test yeşil.
- **Not:** Bu faz sırasında kod tabanında eşzamanlı başka bir oturumun değişiklikleri
  (models.dev kataloğu, prompt-cache token takibi) görüldü; çakışma olmaması için
  her dosya değiştirilmeden önce yeniden okundu.

---

## 2026-10-19 — Proje Adı Değişikliği: MONOCODE → MacroCode

> Kullanıcı talebi: uygulamanın adı kod tabanının her yerinde `MacroCode` olarak değiştirildi.

- **Kapsam:** marka + kalıcı veri yolları + bundle id dahil (kullanıcı onayıyla tam kapsam).
- **Marka/etiket:** `index.html` başlığı ve favicon, `package.json` (`name`, `productName`,
  `description`), `package-lock.json`, `Cargo.toml` (`name`, `lib.name`, `description`,
  `authors`), `Cargo.lock`, `tauri.conf.json` (`productName`, `identifier`, pencere `title`),
  `main.rs` (`macrocode_lib::run()`), UI metinleri (`Titlebar`, `AboutTab`, `/help`,
  oturum dışa aktarım başlıkları), MCP `clientInfo.name`, OpenRouter `X-Title`.
- **Marka URL:** `https://monocode.app` → `https://macrocode.app` (OpenRouter referer).
- **Kalıcı veri yolları:**
  - zustand persist anahtarları: `monocode-sessions` → `macrocode-sessions`,
    `monocode-settings` → `macrocode-settings`, `monocode-workspace` → `macrocode-workspace`,
    `monocode-approvals` → `macrocode-approvals`. *(Eski anahtardaki verilere erişim kalmaz;
    yeni kurulum gibi başlar.)*
  - gizli çalışma dizini: `.monocode` → `.macrocode` (`fs.rs` ignore listesi + backup yolu,
    `policy.ts` `BLOCKED_DIRS`, `context.ts` filtre). *(Eski `.monocode/backups` yedekleri
    yürürlükteki `.macrocode` güvenlik duvarının dışında sayılır.)*
  - bundle identifier: `com.monocode.app` → `com.macrocode.app`.
- **Dosya adları:** logo kaynakları `src-tauri/icons/macrocode-logo.svg`,
  `public/macrocode-logo.svg` yeniden adlandırıldı; dışa aktarım dosya adları
  `macrocode-session-*.{md,json}`.
- **Doğrulama:** `npm test` → 215/215 yeşil; `npm run build` (tsc + vite) temiz, `dist/`
  yeniden üretildi (eski `monocode-logo.svg` artığı temizlendi); `cargo clean` sonrası
  `cargo test --lib` yeniden derlemeyle yeşil.
- **Not:** `src-tauri/target` içindeki eski derleme artıkları klasörün eski adını
  (`MonoCode`) taşıyan bayat yollar içeriyordu; `cargo clean` ile temizlendi.

---

## 2026-10-18 — Faz 1: Güvenlik Denetimi K1 → `undo_patch` Manifest Doğrulaması

> Kaynak: `docs/Güvenlik Denetim Raporu.md` K1 (Kritik). 7 fazlık planın 1/7'si.

- **Kök neden:** `undo_patch`, `.macrocode/backups/manifest.json` içindeki `backup_file`
  alanını doğrulamadan `backup_dir.join(...)` ile çözüyordu. Manifest workspace içinde
  yaşar (3. taraf repo ile dağıtılabilir); `PathBuf::join` mutlak tarafta tam yolu aldığı
  için `backup_file: "/home/kurban/.ssh/id_rsa"` yazan bir manifest → özel anahtar hedefe
  kopyalanıp **gerçek dosya silinebilirdi** (`..` varyantı dahil).
- **Fix (`fs.rs`):** iki yeni katman —
  - `safe_backup_name()`: tek bileşenli ad zorunlu (`/`, `\`, `..`, mutlak yol ve
    `[A-Za-z0-9._-]` dışı karakter reddi).
  - `resolve_backup_inside()`: `backup_dir` + dosyanın canonical hali workspace altında
    olmalı (adı güvenli symlink'in dışarıyı göstermesi de engellenir).
  - `undo_patch` artık `backup_dir.join(&entry.backup_file)` yerine bu doğrulamalı çözümleyiciyi kullanır.
- **Regresyon testleri (3 yeni):** `kotu_niyetli_manifest_red` (mutlak yol / `../` /
  dizin ayracı / geçersiz karakter — hedef değişmez, kaynak silinmez),
  `kotu_niyetli_symlink_yedek_red` (güvenli ad ama dışa symlink),
  `safe_backup_name_kontrolleri` (saf birim testi).
- **Doğrulama:** `cargo test --lib commands::fs` → 18/18 yeşil (eski testler de dahil;
  `apply_patch_ve_undo_calisir` normal akışın bozulmadığını kanıtlar).
- **Sonraki:** Faz 2 (Y1) — bloklu dizin zorlaması (`resolve_rooted` bileşen bazlı +
  `policy.isPathSafe`).

---

## 2026-10-18 — Faz 2: Güvenlik Denetimi Y1 → Bloklu Dizin Zorlaması

> Kaynak: `docs/Güvenlik Denetim Raporu.md` Y1 (Yüksek). 7 fazlık planın 2/7'si.

- **Kök neden:** `BLOCKED_DIRS` (`.git`, `node_modules`, `dist`, `target`, `.tauri`,
  `coverage`, `.vite`, `.macrocode`) yalnızca `list_dir`/`walk`/`glob` çocuk filtrelerinde
  çalışıyordu; `resolve_rooted`'e dizin kontrolü yoktu → `read_file(".git/config")`
  otomatik onaylıydı (token sızıntısı), `.git/**` yazılabilirdi. TS `policy.ts`'te
  bloklu dizin listesi hiç yoktu (`isPathSafe` yalnız `..`/mutlak/secret dosya bakıyordu).
- **Fix (iki katman):**
  - **Rust `fs.rs` → `resolve_rooted`:** path'in **her bileşeni** `is_blocked_dir`'dan
    geçirilir → `read_file`/`list_dir`/`grep_files`/`glob_files`/`write_file`/`apply_patch`
    hepsi aynı kapıdan geçer (`.git/config` okumak da `.git/hooks/pre-commit`'e yazmak da reddedilir).
    Mevcut `walk`/`glob` filtreleri savunma derinliği olarak duruyor.
  - **TS `policy.ts`:** `BLOCKED_DIRS` seti (Rust ile senkron) + `isBlockedDir()` yardımcı
    + `isPathSafe` içine bileşen bazlı ret → `read_file`/`list_dir`/`grep`/`glob` (autoApproved
    yolu) ve `write_file`/`edit_file`/`propose_patch` (auto-edit dahil) reddi.
- **Regresyon testleri:** Rust `bloklu_dizin_tum_araclar_reddedilir` +
  `git_ici_okuma_ve_yazma_reddedilir` (`.git/config` read → "yasaklı dizin", grep/list/
  apply_patch/write_file hepsi err; normal yol etkilenmez). TS `policy.test.ts`
  "Y1 (Faz 2)" bloğu (`isPathSafe` + tüm decideTool yolları, auto-edit modu dahil).
- **Doğrulama:** `cargo test --lib commands::fs` 20/20 · `npm test` 34 dosya / 207 test
  yeşil (3 yeni) · `tsc --noEmit` 0 hata.
- **Sonraki:** Faz 3 (Y2) — exec onay akışının `approved` bayrağıyla yeniden kurulması.

---

## 2026-10-18 — Faz 3: Güvenlik Denetimi Y2 → Exec Onay Akışı Yeniden Kuruldu

> Kaynak: `docs/Güvenlik Denetim Raporu.md` Y2 (Yüksek). 7 fazlık planın 3/7'si.

- **Kök neden:** `decideTool('exec', …)` her modda `autoApproved: false` döner (O6 bilinçli
  karar); `toolExec` ise `if (!d.autoApproved) throw` yapıyordu ve `resolve` onaylayınca
  aynı `defaultRunTool → toolExec` yolunu **aynı `mode`** ile çağırıyordu → onaylansa da
  komut asla çalışmaz, "onay gerekli" hatası alırdı. `/exec` hatası da HELP'te olmayan
  bir komuta yönleniyordu.
- **Fix (3 dosya):**
  - `tools/shell.ts → toolExec`: yeni `opts?: { approved?: boolean; extraAllow?: Record<string, string[][]> }`.
    Guard artık `if (!d.autoApproved && !opts?.approved) throw` — yani exec'i çalıştırabilmenin
    **tek yolu** `approved: true` alan çağrıdır. `decideTool` çağrısına `extraAllow` geçirildi
    (özel allowlist ilk kez bu katmanda işlemeye başladı). Hata mesajı `/exec` → `/apply`.
  - `agent.ts → defaultRunTool`: `opts` parametresi eklendi; `exec` dalında `toolExec`'e
    `approved` + `extraAllow` aktarılıyor. 5 çağrı noktasının 4'ü yalnız `extraAllow`
    geçer; **`approved: true` yalnız `resolve`'ta** (tek nokta, koddan sabitlendi).
  - `extraAllow` artık tüm `defaultRunTool` çağrılarına taşınıyor (önceki 5 çağrı
    noktasının hiçbirinde geçilmiyordu → Faz 6 özel allowlisti ölüydü).
- **Regresyon testleri (7 yeni):** `shell.test.ts` (onaysız ret / `approved` guard'ı
  geçer / allowlist dışı `approved` ile bile ret / `extraAllow` iki yönlü) +
  `agent.test.ts` (resolve(approved:true) → gerçek `toolExec` zinciri "onay gerekli"
  hatası VERMEZ; resolve(approved:false) → "reddetti" ile devam).
- **Doğrulama:** `npm test` 35 dosya / 213 test yeşil (7 yeni) · `tsc --noEmit` 0 hata ·
  `cargo test --lib commands::fs` 20/20 (Rust tarafı etkilenmedi).
- **Not:** `runToolImpl` enjeksiyonu (test/mock) `approved` bayrağını görmez — bu bilinçli;
  mock'lar Rust'a gitmez. Gerçek Tauri'de `resolve → toolExec → exec_cmd` uçtan uca
  entegrasyon testi Faz 7'de (D2 kapsamı) yapılacak.
- **Sonraki:** Faz 4 (O1) — onay ekranında kırpmasız tam komut + serbest-argüman
  komutlarının daraltılması.

---

## 2026-10-18 — Faz 4: Güvenlik Denetimi O1 → Exec Dosya Jail'i + Onay Ekranı

> Kaynak: `docs/Güvenlik Denetim Raporu.md` O1 (Orta → Y2 sonrası Yüksek). 7 fazlık planın 4/7'si.

- **Kök neden:** `check_cmd` yalnız `\n`/`\0` reddediyordu → `cat /etc/passwd`,
  `find /`, `cat .env` allowlist'ten geçiyordu (read_file'daki `.env`/secret koruması
  exec ile deliniyordu). Onay ekranı `JSON.stringify(...).slice(0, 120)` ile uzun
  argümanları **görünmeden** onaylanabilir kılıyordu.
- **Fix:**
  - **Rust `exec.rs`:** `FILE_ARG_CMDS` (cat/head/tail/wc/find/rg/ls/touch/mkdir/prettier)
    + `rm` → `check_file_arg()`: mutlak yol, `..` segmenti, `BLOCKED_DIRS`/`BLOCKED_FILES`
    (fs.rs'ten `pub(crate)` paylaşıldı), `.env.` prefix ve `[pem|key|p12|pfx|db|sqlite]`
    uzantısı argümanlarda reddedilir. Bayraklar (`-la`) ve desenler (`*.ts`) etkilenmez.
    Kontrol boş liste branch'inden ÖNCE çalışır (cat/find serbest-argüman olduğu için
    oradan kaçamaz).
  - **TS `policy.ts`:** `FILE_ARG_CMDS` + `isFileArgSafe` + `execFileArgViolation`
    (Rust ile senkron) → `decideTool('exec')` içinde çift savunma. `execApprovalWarning`:
    npm run/test, pip install, cargo build/run/test, git commit/push/add/stash, go test,
    pytest, prettier/eslint → onay satırında `⚠` uyarısı (bileşen `--col-warn`).
  - **UI `Terminal.tsx`:** exec onayı artık `exec · cmd arg1 arg2` şeklinde **kırpılmadan**
    (diğer araç türlerinde kırpmasız JSON, eski 120 sınırı kalktı) + uyarı satırı.
  - **Dokümantasyon (O1-d):** `allowlist.json` `_note`'una "allowlist 'hangi komut'u
    kısıtlar, 'ne yaptığını' değil" kararı yazıldı.
- **Regresyon testleri (3 yeni):** Rust `o1_dosya_argumani_jail` (16 assertion) +
  `o1_rm_jail`; TS "dosya argümanı jaili decideTool'da" (17 assertion) + "onay uyarısı" (8).
- **Doğrulama:** `cargo test --lib` 39/39 (3 yeni) · `npm test` 35 dosya / 215 test yeşil
  (2 yeni) · `tsc --noEmit` 0 hata.
- **Sonraki:** Faz 5 (O3) — `sql:allow-execute` capability + denetim kaydı kurtarma.

---

## 2026-10-16 — Faz 6: Güvenlik & İzin UX → `v0.1.0` (sürüm sabit)

- **Allowlist uzantısı:** `policy.ts` (`parseCustomLine`/`parseCustomAllowList`, `rm` satırı geçersiz) + `settings.customAllowList` + Sohbet sekmesi textarea; `decideTool`/`isExecAllowed` `extraAllow` parametreli (saf, drift yok); exec hep onaylı (O6).
- **Denetim logu:** `audit_log` tablosu (frontend DDL + Rust migration v3) + `db.ts` (`appendAudit`/`readAuditLog`, ateşle-bırak) + agent karar noktalarında `denied/allowed-auto/allowed-approval/approved/rejected` + `/audit [n]` + `auditEnabled` ayarı.
- **Jail rötuşları:** Windows ayırıcı dönüşümü, `.git` içi symlink baskını, glob üst-dizin desenleri (Rust testleriyle sabitlendi; kod değişmedi).
- **CI + dokümantasyon:** `.github/workflows/ci.yml` (tsc + vitest + build + fmt + cargo test) + `CONTRIBUTING.md` (faz kapanış kuralı + allowlist prosedürü).
- **Doğrulama:** `tsc` 0 hata · `npm test` 31 dosya / 164 test yeşil · `npm run build` ok · `cargo test --lib` 29/29 (3 yeni) · `cargo fmt` temiz.
- **Sürüm:** sabit `0.1.0` (kullanıcı isteği; haritadaki `0.7` uygulanmadı).

---

## 2026-10-16 — Faz 5: MCP + Sub-agent/Plan → `v0.1.0` (sürüm sabit)

- **Protokol/istemci:** `mcp/protocol.ts` (JSON-RPC 2.0 + `McpError`, 4KB kırpma) + `client.ts` (initialize/list/call, timeout) + `transports/http.ts` (JSON/SSE, id eşleşmeli) + `transports/stdio.ts` (Rust köprüsü, bildirim satırı atlar).
- **Registry/havuz:** `mcp:<sunucu>:<araç>` namespace (`makeMcpServerId` TR slug); policy hep onaylı; `pool.ts` (5 dk cache, config değişiminde yeniden bağlanma, düşeni atma + havuzdan düşürme).
- **Rust:** `mcp_spawn/write/read/kill` (tokio subprocess, `kill_on_drop`, cwd jail); `McpState` + pencere-kapanış hook'u; shell plugin yok.
- **Ayarlar:** MCP sekmesi (transport, komut/URL, keşif, izinler, env); env değerleri keystore `custom_<id>` blob'unda, metadata persist'te.
- **Agent:** `extraTools` (MCP registry) + `disallowTools` koruması; `plan` tool (auto, terminalde listelenir); `runSubagent` (salt-okunur, kendi bütçesi, max 4 tur).
- **Doğrulama:** `tsc` 0 hata · `npm test` 30 dosya / 160 test yeşil · `npm run build` ok · `cargo test --lib` 26/26 · `cargo fmt` temiz.
- **Sürüm:** sabit `0.1.0` (kullanıcı isteği; haritadaki `0.6` uygulanmadı).
- **Açık:** gerçek MCP sunucusuyla uçtan uca duman testi; HTTP origin için CSP derleme-anı genişletmesi (README'de); koordinatörün alt-agentı otomatik çağırması (takip).

---

## 2026-10-16 — Faz 4: Provider Sertleştirme → `v0.1.0` (sürüm sabit)

- **Reasoning sözleşmesi:** `StreamChunk.reasoning/thinking` + `ThinkingBlock` + `TokenUsage.reasoning` (output'a dahil değil, maliyete dahil); `mergeUsage` tek birleştirme noktası. DeepSeek `reasoning_content`, o-series `reasoning_tokens`, Anthropic `thinking_delta`/`signature_delta` akıştan çekilir.
- **Tek Rust yolu (K7):** `buildAnthropicMessages` TS'de saf kurulur (tool_result birleştirme + thinking imzalı taşıma + vision base64); Rust saf proxy (`tools`/`thinking`/`temperature`/`top_p` geçirir, `StreamAcc` ile tool_use + imzalı thinking biriktirir). Tauri'de tüm Anthropic istekleri Rust'tan; invoke hatasında fetch fallback korunur.
- **UI:** `Message.reasoning/thinking` kalıcı + export dahil; `MessageLine` `⠿ düşünüyor` dim bloğu + `showThinking` ayarı (Sohbet sekmesi).
- **Cost:** `costForTokens` (reasoning output fiyatından) + `sessionCost` toplam; `/tokens` reasoning satırı + toplam maliyet (reasoning dahil); agent `done` usage'ı son mesaja yazılır.
- **Doğrulama:** `tsc` 0 hata · `npm test` 23 dosya / 138 test yeşil (yeni: reasoning 4 + pricing 2 + agent 1 + session 1 + commands 1) · `npm run build` ok · `cargo test --lib` 24/24 (3 yeni) · `cargo fmt` temiz.
- **Sürüm:** sabit `0.1.0` (kullanıcı isteği; haritadaki `0.5` uygulanmadı).
- **Açık:** gerçek Anthropic anahtarıyla thinking+tool duman testi; `tauri build` (webkit yok).

---

## 2026-10-15 — Faz 3: Tool Seti Genişlemesi → `v0.1.0` (sürüm sabit)

- **Allowlist tek kaynak:** `lib/engine/allowlist.json` (TS import + Rust `include_str!`); geniş tablo (git add/commit/stash/show/push, cargo clippy, pytest/tsc/go test/find/rg/cat/head/tail/wc/which/mkdir/touch, eslint/prettier, pip install, `rm` yalnız `-i`). `rm -i -rf`/`-f`/`--force` reddedilir (TS+Rust aynı kural).
- **Rust:** `grep_files` regex modu (bozuk regex Türkçe hata), `read_file` offset (1-tabanlı sayfalama), `glob_files` (ignore+secret filtreli, jail), `write_file` O_EXCL (`dosya zaten var · edit_file kullan`). `regex` + `glob` crate. `glob_files`/`write_file` invoke kayıtlı.
- **TS motor:** 9 tool (`grep.regex`, `glob`, `read_file.offset`, `write_file`, `todo`); policy: okuma/glob/todo auto, `write_file` auto-edit'te auto, exec asla auto (O6). `tools/write.ts` + `tools/todo.ts` (history'den `deriveTodoState`, son 50 mesaj); agent system prompt'a aktif todo bloğu; todo sonucu terminalde listelenir.
- **Doğrulama:** `tsc` 0 hata · `npm test` 22 dosya / 129 test yeşil (yeni: policy drift+rm+todo/write/toolspec) · `npm run build` ok · `cargo test --lib` 21/21 (4 yeni) · `cargo fmt` temiz.
- **Sürüm:** sabit `0.1.0` (kullanıcı isteği; haritadaki `0.4` uygulanmadı).

---

## 2026-10-15 — Faz 2: Context Bütçesi & Compaction → `v0.1.0` (sürüm sabit)

- **Token tahmini:** `lib/engine/tokens.ts` (chars/4 + overhead + tool JSON + görsel; `windowFor` registry, bilinmeyende 200_000; `budgetFor` window × 0.6).
- **Compaction:** `lib/engine/compact.ts` (`COMPACTION_THRESHOLD` 0.75; `shouldCompact`/`splitAtCompactionPoint` + tool-çifti bütünlüğü/`compactHistory`/`compactSessionMessages`; özet `[özet · tarih]` max 2000 karakter, transcript kırpık).
- **Özetleyici:** `lib/summarize.ts` (`summarizerConfig` + `makeSummarizeFn`, boşsa aktif model); `store/settings` + `SettingsModal/ChatTab` ("Özetleyici model", boş = aktif).
- **Akış:** `useStream`/`useAgent` gönderim öncesi otomatik compaction (ephemeral + `/// context özetlendi` satırı, hatada özgün geçmişle devam); `/compact` (`App.tsx`) kalıcı (özet başa, yeniler korunur, id/timestamp korunur).
- **Doğrulama:** `tsc` 0 hata · `npm test` 20 dosya / 117 test yeşil (yeni: tokens 6 + compact 8 + summarize 4 + /compact help) · `npm run build` ok. Rust değişikliği yok.
- **Sürüm:** sabit `0.1.0` (kullanıcı isteği; haritadaki `0.3` uygulanmadı).

---

## 2026-10-14 — Faz 1: Agent Döngüsü Sağlamlığı + İnteraktif Onay → `v0.1.0` (sürüm sabit)

- **G1 şema:** `Message`'e `toolCalls`/`toolCallId`/`toolName`/`isError` (K5); tool sonuçları `system` rolünde saklanır, `toProviderMessages` `role:'tool'`'a çevirir. `store/session`: `addToolMessages` + `appendToolCalls`. `normalizeSession` roundtrip ile korunur (`commands.test`).
- **G2 duraklatılabilir döngü:** `createAgentRun` (`step`/`resolve`/`serialize`/`abort`) + `AgentStepResult` (`done`/`needs-approval`); `runAgent` geriye uyumlu durur. `resolve` reddi `isError:true` "kullanıcı reddetti" ile devam eder (K2); `exec` hep onaylı (K3). Patch önizlemesi `tool_preview` olayı (kalıcı değil), apply/reject `tool_result` (kalıcı).
- **G3 kalıcı kuyruk:** `lib/engine/approvals.ts` (SQLite `pending_approvals` + bellek + localStorage fallback) + `db.ts` DDL + Rust migration v2. Boot'ta `restoreApprovals` → `pendingBySession`.
- **G4 geçmiş:** `useAgent` history `AgentHistoryItem[]` (tool alanları dahil), `.slice(-40)` + kopan tool çifti geriye taraması. `toProviderMessages` C.6 temizliği (orphan call düşer, sahipsiz sonuç user'a çevrilir).
- **G5 UI:** `Terminal` satır içi `[ONAYLA ✓ Enter] [REDDET ✗ Esc]` + `InputBar` boşken Enter/Esc + meta bar sayacı. `/apply` aktif run'da `resolve` yolundan devam eder.
- **G6 retry:** `withRetry` (yalnızca 429/≥500 + `TypeError`; 400/401/abort asla; backoff+jitter tavan 4000ms) — agent `streamOneTurn` + `useStream` tek noktasından; fallback korunur.
- **Doğrulama:** `tsc` 0 hata · `npm test` 17 dosya / 99 test yeşil (yeni: retry 4 + approvals 2 + session 3 + agent 3 + commands 1) · `npm run build` 93→~286kB · `cargo test --lib` 17/17.
- **Sürüm:** sabit `0.1.0` (`package.json` + `tauri.conf.json` + boot satırı oynamadı).

---

## 2026-10-06 — Çekirdek Motor Faz A–G + Rust `stream_anthropic` aktif

- **Faz A (tool-calling):** `common.ts` → `tools?: ToolDefinition[]`, `toolCalls?: ToolCall[]`, `usage?: TokenUsage`. OpenAI/Anthropic/Gemini tool streaming; `engine/toolspec.ts` kanonik 5 tool + `toAnthropicTools` / `safeParseArgs`; `engine/providers.ts` (`supportsTools`, toolsuz modelde sessiz düşüş).
- **Faz B (context):** `engine/context.ts` — ignore/secret/budget/prioritize + `summarizeWorkspace`.
- **Faz C (fs):** Rust `list_dir` / `read_file` / `grep_files` (root jail, secret blok) + `engine/tools/fs.ts` + `policy.ts` client jail.
- **Faz D (patch):** Rust `apply_patch` (backup + atomic) + `engine/tools/patch.ts` (diff önizleme, `propose → /apply → apply`, tek kullanımlık id).
- **Faz E (shell):** Rust `exec_cmd` (allowlist, timeout 15sn, 8k truncate) + `engine/tools/shell.ts`.
- **Faz F (agent):** `engine/agent.ts` (`runAgent`, maxSteps 8, onay-bekleyenlerde durur) + `hooks/useAgent.ts` (history son 20 mesaj, workspace etiketi systemPrompt'a eklenir, `tool_call`/`tool_result` eventleri extras'a). Workspace seçiliyse chat yerine agent çalışır.
- **Faz G (skills):** `engine/skills.ts` registry (`repo-guide` yerleşik) + `/skill`.
- **UI:** `store/workspace.ts` (root/label/approvalMode, persist `macrocode-workspace`), `App.tsx` → `/root` `/files` `/apply` `/skill` `/compact`, `/help` 16 satır. `setProvider`/`setModel` artık `updateSessionModel` ile aktif session'ı da günceller.
- **Rust kayıtları:** `lib.rs` → list_dir/read_file/grep_files/apply_patch/exec_cmd + stream_anthropic; `Cargo.toml` → tokio + reqwest + futures-util. `ChatMsg` pub yapıldı.
- **Anthropic yolu netleşti:** Tauri + toolsuz chat → Rust proxy (`stream_anthropic`, `Channel<StreamEvent>`); tarayıcı-dev veya tool'lu çağrı → doğrudan `fetch`. Eski stub kaldırıldı.

## 2026-10-08 — Faz H: Provider Registry (7 provider, capability, model bazlı `maxOutput`)

- `Provider → Model → Capabilities → Agent` zinciri kuruldu. 7 provider: anthropic/openai/gemini/ollama/openrouter/deepseek/xai.
- `openaiCompatible.ts` fabrikası (openai/openrouter/deepseek/xai). Yeni provider = 1 dosya + registry kaydı.
- Model bazlı `maxOutput` (eski Anthropic 4096 sabiti kalktı; Anthropic `min(maxOutput, 16384)`, OpenAI `max_tokens`/`max_completion_tokens`, Gemini `generationConfig.maxOutputTokens`, Ollama `options.num_predict`).
- `deepseek-reasoner` toolsuz/reasoning olarak ayrıştı.
- Titlebar capability rozetleri (🛠👁🧠), `/model` capability satırı (`tools✓/vision✓/reasoning✓`).
- `commands.test.ts` güncel modellere uyarlandı (gpt-6.1-sol + capability satırı).
- Güncel default modeller: `claude-opus-5-5`, `gpt-6.1-sol`, `gemini-3.8-flash`, `llama3.3`, `openrouter/auto`, `deepseek-chat`, `grok-4.20`.

## 2026-10-08 — P0/P1: ground-truth, migration, suggest, vision uçtan uca

- **P0-2 model ID ground-truth:** OpenRouter `/v1/models` (public, 468 model) ile doğrulandı: `openrouter/auto`, `openai/gpt-6.1-sol`, `deepseek/deepseek-chat`, `x-ai/grok-4.7`, `x-ai/grok-4.20` OK. Düzeltme: `anthropic/claude-sonnet-5-5` (tireli) OpenRouter'da YOK → doğrusu noktalı `anthropic/claude-sonnet-5.5` (`openrouter.ts` + `REMOVED_MODEL_MAP`). Native Anthropic/OpenAI/DeepSeek/xAI/Gemini ID'leri anahtarsız doğrulanamadı — gerçek anahtarla duman testi açık kaldı.
- **P0-3 eski model migration:** `REMOVED_MODEL_MAP` (10 girdi: gpt-4o→gpt-6.1-sol, gpt-4o-mini→gpt-6-luna, o3→gpt-6.1-sol, o4-mini→gpt-6-luna, sonnet-4-6→sonnet-5-5, opus-5→opus-5-5, haiku-4-5→haiku-5-5, gemini-2.5-pro→3-pro, gemini-2.5-flash→3.8-flash, OR tireli slug→noktalı) + `migrateModelId` / `migrateProviderModel`; `db.ts` (`parseSession`) + `commands.ts` (`normalizeSession`) import yolunda uygulanır, özel/boş ID korunur; 2 yeni vitest eklendi.
- **P1 suggest:** `suggestProvider()` (önek + harf skoru), `/provider` ve `getProvider` hatasında "bunu mu demek istedin" önerisi.
- **P1 vision uçtan uca:** `Message.images` + `ChatItem.images` → provider formatları (Anthropic blocks / OpenAI `image_url` / Gemini `inline_data` / Ollama `images`; Rust proxy görselde fetch'e düşer) → InputBar `[IMG]` (canvas 1568px JPEG, max 4) → Terminal thumbnail → vision'suz modelde erken err + export notu.
- **P1 test:** `openaiCompatible.test.ts` (stream/usage/tool/error/headers/max_tokens/vision + registry bütünlüğü + suggest).

## 2026-10-08 — Çözülen sınırlamalar

1. `stream.rs` stub → `stream_anthropic` aktif. Kalan gap: Rust proxy tool-call desteklemez.
2. `csp: null` → kısıtlı CSP aktif (`tauri.conf.json`, bkz. Güvenlik bölümü).
3. `fontSize` görsel etkisiz → çözüldü (`:root` `--font-size` canlı bağ).
4. Full-snapshot DB yazma → çözüldü (transaction içinde `INSERT OR REPLACE` + stale silme, `db.ts`).
5. Session model/provider kilidi → çözüldü (`updateSessionModel` ile Titlebar/`/model`/`/provider` aktif session'ı da günceller).
6. Test dosyası yok → engine + providers vitest'leri eklendi (`agent/context/policy/toolspec/patch/openaiCompatible/commands`).
7. `src/Memorybank/` boş klasörü silindi.

## 2026-10-08 — Güvenlik Sertleştirme + UI Temizliği

Doğrulama: `cargo check --lib` temiz, `cargo test commands::fs` 3/3, JSON geçerli. `npm` ortamda yoktu → TS tarafı API-stabil tutuldu.

- **20.1 `exec_cmd` timeout:** Ölü kod (`let _ = timeout`) kaldırıldı; `tokio::process::Command::output()` artık `tokio::time::timeout(timeout, …)` ile sarılı (`exec.rs:81-92`). Aşımda `kill_on_drop(true)` process'i öldürür, `"komut zaman aşımına uğradı"` döner. Aralık aynı: 1–30sn (varsayılan 15sn).
- **20.2 `exec_cmd` workspace jail:** Yeni opsiyonel `root: Option<String>` (`exec.rs:54-79` + `shell.ts:40-43`); doluysa `cwd` canonicalize edilip `starts_with` ile doğrulanır, değilse `"cwd workspace dışına çıkamaz"`. Frontend (`toolExec`) her çağrıda `root` gönderir. `Option` olduğu için eski IPC yükleri kırılmaz. Ulaşılamaz `rm/sudo/chmod…` ölü kontrolü silindi (allowlist zaten reddediyordu).
- **20.3 CSP + shell saldırı yüzeyi:** `tauri.conf.json` `csp: null` → kısıtlı policy (Google Fonts + 6 AI API hostu + localhost/127.0.0.1). `lib.rs`'ten `tauri_plugin_shell::init()`, `capabilities/default.json`'dan `shell:default`, `Cargo.toml`'dan `tauri-plugin-shell` kaldırıldı. `src/` içinde `plugin-shell` importu yok (`exec_cmd` tek shell yoludur). `package.json`'daki `@tauri-apps/plugin-shell` bilerek bırakıldı (kaldırılırsa `package-lock.json` senkronu bozulur; backend izni kalktığı için güvenlik etkisi yok).
- **20.4 Frontend tekilleştirme (davranış değişikliği yok):** Yeni `src/lib/tauri.ts` tek `isTauri()` tanımı (`db.ts`, `settings.ts`, `rustStream.ts` buraya bağlandı). `providerNeedsKey` tek tanımı `store/settings.ts`'te (`PROVIDER_DEFS` tabanlı; `useStream.ts` import + re-export eder).
- **20.5 Terminal + App.tsx:** `Terminal.tsx` her token'daki `out.sort(O(n log n))` kaldırıldı (mesajlar kronolojik, extras hep en yeni → birleştirme yeterli). `App.tsx` `extrasBySession` session başına 200 satırla cap'lendi; silinen session'ların `extras/clearedBefore` kayıtlarını budayan effect eklendi. Boot anahtar-durum satırı 4 hardcoded provider yerine `PROVIDER_IDS` üzerinden dinamik (openrouter/deepseek/xai eksikti).

## 2026-10-08 — Doğrulama kayıtları

Her `npm run test` / `npm run build` / `cargo check` koşusundan sonra bu tablo güncellenir.

| Komut | Sonuç | Not |
|---|---|---|
| `npm run test` (vitest 4.1.11) | ✅ 6 dosya / 39 test yeşil (~1s) | `commands.test.ts` güncel modellere uyarlandı (gpt-6.1-sol + capability satırı) |
| `tsc --noEmit` | ✅ 0 hata | SettingsModal Draft cast düzeltmesi sonrası temiz |
| `npm run build` | ✅ yeşil (72→76 modül) | `@tauri-apps/api/core.js` chunk notu kozmetik; SettingsModal dinamik import kaldırıldı |
| `cargo check` | ⚠️ bloklu | `javascriptcoregtk-4.1.pc` yok → `webkit2gtk-4.1` + full Tauri system deps gerekli |
| `rustfmt --check` (keystore.rs) | ✅ yeni kod format-temiz | Tek diff pre-existing `read_key` zincirinde |
| P0-2 ground-truth | ⚠️ kısmi | OpenRouter 468 model OK; tireli OR slug düzeltildi; native ID'ler anahtarsız doğrulanamadı |
| P0-3 migration | ✅ tamam | `REMOVED_MODEL_MAP` 10 girdi; `db.ts` + `commands.ts` yolunda uygulanır; 2 yeni vitest |
| `cargo check --lib` (§20 sonrası) | ✅ temiz | `exec.rs` timeout+jail + shell kaldırma sonrası |
| `cargo test --lib commands::fs` | ✅ 3/3 geçti | `parent_dir/mutlak_yol/secret` jail testleri |
| JSON geçerlilik | ✅ OK | `package.json`, `tauri.conf.json`, `capabilities/default.json` doğrulandı |
| `npm run build` / `npm test` (§20 sonrası) | ⚠️ koşulamadı | Ortamda Node yok; Node'lu makinede koşulmalı |
| `npm run build` / `npm test` (2026-10-09) | ✅ yeşil | Taşınabilir toolchain Node v22.23.3 (`/tmp/opencode/toolchain`): `tsc` 0 hata + vite 81 modül + favicon `dist/` kökünde; **7 dosya / 52 test yeşil** |

## 2026-10-09 — Dokümantasyon ayrımı (bu işlem)

- `ARCHITECTURE.md` sadece **güncel proje mimarisi** olacak şekilde sadeleştirildi: tarihli faz anlatımları (§18), doğrulama kayıtları (§19), güvenlik işlem detayları (§20) ve `~~çözüldü~~` geçmişleri (§15) buraya taşındı.
- Stale mimari bilgiler güncellendi: shell plugin kaldırma, 7 provider'lı keystore, güncel model ID'leri, model bazlı `maxOutput`, `Message.images`, `workspace` store, `tauri.ts` tekilleştirmesi, dinamik boot satırı, extras cap, terminal sort kaldırma.
- Yeni kural: mimari değişikliği = `ARCHITECTURE.md` güncelle + buraya tarihli işlem ekle.

## 2026-10-09 — Logo değişimi + bundle ikonları üretildi

- Yeni logo (`src-tauri/icons/macrocode-logo.svg`, 512×512: siyah yuvarlak kare + neon yeşil `m<` monogramı) uygulamanın logosu olarak dahil edildi.
- Tespit: `tauri.conf.json` → `bundle.icon` 4 dosya gösteriyordu ama klasörde hiçbiri yoktu (`tauri build` kırık olurdu). SVG'den 4 dosya üretildi:
  `32x32.png` + `128x128.png` (`rsvg-convert`), `icon.ico` (16/32/48/256 PNG-sıkıştırmalı girdiler),
  `icon.icns` (ic07–ic10: 128/256/512/1024 PNG verili). Doğrulama: `file` → `MS Windows icon resource - 4 icons` /
  `Mac OS X icon, "ic07" type`. (Not: ImageMagick `.ico`/`.icns` uzantısına düz PNG yazdığı için konteynerlar
  python3-stdlib betikle kuruldu: `/tmp/opencode/make_icons.py` — ICO: `00 00 01 00` başlık + PNG blob'lar;
  ICNS: `icns` sihri + `ic07..ic10` elemanları.)
- Favicon bağlandı: `public/macrocode-logo.svg` (kaynağın birebir kopyası) + `index.html` →
  `<link rel="icon" type="image/svg+xml" href="/macrocode-logo.svg">`.
- `tauri.conf.json` değişmedi (zaten doğru 4 dosyayı gösteriyordu; dosyalar artık mevcut).
- UI: Titlebar ortaya 18px logo eklendi (`Titlebar.tsx` + `.titlebar-logo` CSS; dekoratif, `draggable=false`,
  göreli yol — dev/preview/Tauri'de çözülür, CSP `img-src 'self'` kapsamında).
- UI: Titlebar ortaya 18px logo gösteriyor (`Titlebar.tsx` + `.titlebar-logo`).

## 2026-10-09 — Kritik sıkıntılar turu (K1/K3/Y1/Y2/Y3/O1/O2/O3 düzeltildi)

Detaylı incelemede bulunan kritik/yüksek/orta sorunların fixleri:

- **K1 TLS kök sertifikası:** `Cargo.toml` → reqwest'e `rustls-tls-native-roots` eklendi
  (yalnızca `manual-roots` vardı = boş root store → `stream_anthropic` HTTPS el sıkışması patlıyordu).
  + `anthropic.ts` → Rust yolu yanıt başlamadan düşerse fetch'e geri döner (metin aktıysa düşmez).
- **K3 Rust `max_tokens` sabiti:** `stream_anthropic` artık `max_tokens: Option<u32>` alıyor;
  frontend `min(maxOutput,16384)` gönderiyor (bilinmeyende 4096). Varsayılan yol da model bazlı oldu.
- **Y1 symlink jail bypass:** `resolve_rooted` (`fs.rs`) final hedef mevcutsa canonicalize edip
  jail'i tekrar denetliyor (yeni dosya → parent kontrolü). 3 yeni test (dışarı symlink red, içeri kabul, yeni dosya).
- **Y2 exec allowlist:** `exec.rs` `check_cmd` prefix tablosuna çevrildi (frontend `policy.ts` ile birebir:
  `node/npx` sadece `--version`, `npm run` prefix'li, `cargo` check/test/build...). `node -e` / `npx <paket>` /
  `npm install` artık backend'de de red. 2 yeni test.
- **Y3 saldırı yüzeyi:** `capabilities/default.json`'dan `store:default` çıkarıldı
  (frontend plugin-store JS kullanmıyor — yalnızca `invoke`; Rust tarafı etkilenmez).
- **O1 abort israfı:** `stream.rs` kanal kapanınca akışı bitiriyor (`send` Err → `return Ok`).
- **O2 SSE toleransı:** bozuk satır akışı öldürmüyor, atlanıyor (fetch yoluyla aynı). 4 yeni `stream` testi.
- **O3 usage overwrite:** `useStream` + `agent` artık usage'ı max-birleştiriyor (Anthropic input kaybolmuyor).
- **Biçim:** 6 Rust dosyası `rustfmt` ile temizlendi (bu toolchain'in stilinde pre-existing farklar da vardı).
- **Doğrulama:** `cargo check --lib` ✅ temiz · `cargo test --lib` ✅ 12/12 (9 yeni: fs 3 + exec 2 + stream 4; 3 eski jail testi) · `rustfmt --check` ✅ · capabilities JSON ✅.
- **Frontend doğrulama (2026-10-09, taşınabilir toolchain Node v22.23.3 `/tmp/opencode/toolchain`):**
  `npm run build` ✅ (`tsc` 0 hata + vite 81 modül; bilinen kozmetik chunk uyarısı; favicon `dist/` köküne kopyalandı) ·
  `npm test` ✅ 7 dosya / 52 test yeşil (~1s).
  Gerçek Anthropic anahtarıyla duman testi hâlâ açık (K1'in fiilî kanıtı + `tauri dev` webkit bağımlılıkları eksik).

## 2026-10-09 — Faz 1: sekmeli Ayarlar + Sağlayıcılar sekmesi

- `SettingsModal.tsx` → `SettingsModal/` klasörü (kabuk + 5 sekme; `App.tsx` importu değişmedi).
  Sağlayıcılar sekmesi tam işlevsel: maskeli anahtar (`key_hint` → `••••a1b2`, 3 durumlu alan:
  değişmedi/yazıldı/silindi), 3 durumlu bağlantı testi (`validateDetailed`: bağlı/geçersiz/ağ hatası),
  özel base URL (4 OpenAI-uyumlu), Ollama model keşfi (`listOllamaModels`), özel uç ekle
  (ad+baseURL+anahtar+modeller, varsayılan yap). Modeller/Sohbet sekmelerine mevcut
  kontroller taşındı; Dil/Hakkında yer tutucu (Faz 4).
- Yeni tipler: `CustomEndpoint` (`types`), `validate.ts`, `custom.ts` (TR transliterasyonlu slug,
  `Provider` birliğine dokunulmadı). `openaiCompatible` ayar `baseUrl` override'ı okuyor.
- Store: `baseUrlOverride/customEndpoints/activeEndpointId` (+ persist) ve `customSecrets`
  (yalnızca bellek — `partialize`'da `{}`). `useStream` özel uç dalı, `useAgent` erken ret.
- Rust (önce gözle yazılmıştı, bu turda doğrulandı):
  `normalize_provider` `custom_*` öneki + `key_hint` komutu + kayıt (`lib.rs`, `mod.rs`) + 3 test.
- **Doğrulama (bu tur):** `cargo check --lib` ✅ temiz · `cargo test --lib` ✅ **15/15**
  (3 yeni keystore: yerleşik/custom-kabul/custom-red) · `rustfmt --check` ✅ (1 satır-uzunluğu düzeltildi) ·
  IPC sözleşme: `key_hint` adı/parametresi + `custom_<slug>` kuralı TS↔Rust uyumlu (küçük harf, ≤48, `[a-z0-9-]`) ·
  `npm run build` ✅ 0 hata · `npm test` ✅ 9 dosya / 61 test.
- Dürüstlük: bilgi satırı keychain İDDİA ETMİYOR ("bu cihazda saklanır (keys.json)").
- **Doğrulama (Node toolchain):** `npm run build` ✅ 0 hata (89 modül) ·
  `npm test` ✅ 9 dosya / 61 test (2 yeni dosya: validate 5 test + custom 4 test).
- **Kalan tek doğrulama (bu makinede imkânsız):** canlı Tauri çalıştırma (webkit2gtk yok):
  ayarları aç → anahtar gir → maskeli görünüm → test et → kaydet → yeniden başlat → kalıcılık kontrolü.

## 2026-10-09 — Faz 2: Modeller sekmesi (2a–2e)

- **2a birleştirme + aç/kapa:** `resolveModels` (registry + custom, çakışmada custom kazanır) +
  `isModelEnabled`; lookup'lar opsiyonel `customs` parametresi aldı (geriye uyumlu).
  Titlebar/`/model`/vision/agent aynı birleşimi kullanıyor; `CommandContext.customModels?` eklendi.
- **2b elle ekleme + yenileme:** `discovery.ts` (openrouter anahtarsız / ollama / openai / gemini;
  bulunanlar otomatik eklenmez, "ekle" ile `customModels`'a) + `CustomModel` (id+provider+caps).
- **2c parametreler:** `ProviderConfig.params` + `sanitizeParams` (thinking topP'yi ezer);
  eşleme: Anthropic (temp/top_p/thinking, temp=1 + fetch yoluna düşer), OpenAI-uyumlu (16k tavan),
  Gemini (`generationConfig`), Ollama (`options`). `useStream`/`useAgent` geçiriyor.
- **2d yedek model:** sohbette tek retry (metin akmadıysa; `onFallback` → `/// yedek model kullanıldı`).
  Ajan ve özel uç akışında yok.
- **2e fiyat:** `pricing.ts` (1M USD birimi, `$0.0000` hassasiyeti) + `/tokens` eki
  (`tokenSummaryLine(session, prices?)` — mevcut testler kırılmadı).
- **Doğrulama:** `npm run build` ✅ 0 hata · `npm test` ✅ 13 dosya / 79 test
  (4 yeni dosya: params/resolve/discovery/pricing, +18 test). Rust değişikliği yok → cargo gerekmedi.

## 2026-10-11 — P0 Düzeltmeleri: Güvenlik Sertleştirmesi (O6) + Yerel (Native) Tool Calling Formatı

- **P0 Güvenlik (O6 Düzeltmesi):** `policy.ts` içindeki `decideTool('exec', ...)` mantığında `auto-read` ve `auto-edit` modlarında shell komutlarının yetkisiz otomatik onaylanmasına (`autoApproved: true`) yol açan kritik açık kapatıldı. Artık `exec` hiçbir standart modda (`manual`, `auto-read`, `auto-edit`) otomatik onaylanamaz; kabuk komutları her zaman kullanıcı onayı (`autoApproved: false`) gerektirir. `policy.test.ts` güncellendi ve doğrulandı.
- **P0 Yerel (Native) Tool Calling:** Çok turlu agent döngüsünde sahte metin (`(araç çağrısı: ...)` ve `[araç:sonuç]`) yerine standart sağlayıcı protokollerine geçildi:
  - `ChatItem` ve `AgentHistoryItem` arayüzlerine `toolCalls`, `toolCallId`, `toolName`, `isError` alanları eklendi.
  - `agent.ts`: `runAgent` artık asistan mesajını yerel `toolCalls` ile, araç sonucunu ise `role: 'tool'` ile kaydeder.
  - `openaiCompatible.ts`: `role: 'tool'` (`tool_call_id` ile) ve asistan `tool_calls` dizisi native OpenAI `chat/completions` formatında gönderilir.
  - `anthropic.ts`: `buildAnthropicMessages` ile asistan içeriği `tool_use` bloklarına, araç sonuçları ise ardışık birleştirilerek `user` mesajı içindeki `tool_result` bloklarına dönüştürülür (Anthropic ardışık rol ve tool standartlarına tam uyum).
  - `gemini.ts`: `buildGeminiContents` ile model mesajı `functionCall` partlarına, araç sonuçları ise `function` rolü altında `functionResponse` partlarına dönüştürülür.
  - `ollama.ts`: `role: 'tool'` ve asistan `tool_calls` eşlemesi sağlandı.
- **Testler & Doğrulama:**
  - Yeni `src/lib/providers/nativeTools.test.ts` eklendi (Anthropic tek/çoklu `tool_result` birleşimi ve Gemini `functionResponse` testleri).
  - `agent.test.ts` ve `openaiCompatible.test.ts` yeni native tool formatı assertion'ları ile güçlendirildi.
  - **14 dosya / 84 vitest testi yeşil** (~3.4s).
  - `tsc --noEmit && vite build` 0 hata ile derlendi (92 modül).
  - `cargo test --lib` 15/15 test yeşil.

## Açık kalanlar (sonraki tur)

- `App.tsx`'teki inline `/root|/files|/apply|/skill` dallarının `commands.ts`'e taşınması.
- Token-bazlı bağlam kırpma (`useAgent` sabit 20 mesaj yerine budget tabanlı).
- Blok düzenleme (`search_replace`) ve `.macrocode/backups/` mimarisi (O5).
- `exec_cmd` çıktılarının anlık streaming ile akıtılması.
- Native provider model ID'lerinin gerçek API anahtarıyla duman testi.
- Büyük geçmişlerde `updateLastMessage` performansı (her token'da full array kopyası).
- Uzak özel Ollama URL'leri CSP `connect-src`'ye takılır — gerekirse genişletme.
- `git init`, ESLint/Prettier + CI.
- **K2 (ertelendi, büyük iş):** `keys.json` düz metin — stronghold/OS keychain geçiş tasarımı.
- **O4:** vision görselleri localStorage/SQLite şişmesi (persist ayrımı + boyut guard'ı).
- Titlebar logo `img` eklendi (SVG bileşen notu kapandı).

