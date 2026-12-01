# MacroCode · Antigravity Arayüzü Uygulama Planı

> Bu dosya Plan modunda oluşturuldu. Proje dosyalarında değişiklik yapılmadı.
> Referans tasarım: `design/antigravity-ui.html` (tek dosya, mock veri, etkileşimli prototip).
> Uygulamaya geçmek için Build/Implementation agent moduna geçilmelidir.
> Not: Kullanıcı planı prototipin “yanına” istemiş olsa da Plan modu kuralı gereği dosya yalnızca bu dizine yazıldı; uygulama aşamasında istenirse `design/` altına kopyalanabilir.

---

## 0. Strateji kararı (önce onaylanmalı)

**Öneri: mevcut terminal arayüzünü bozmadan yeni yüzeyi opt-in olarak eklemek.**

- Ayarlarda `uiSurface: 'classic' | 'agent'` tercihi (varsayılan: `classic`, 1.2.x için güvenli).
- Kullanıcı yeni yüzeyi seçtiğinde `App.tsx` kabuğu `AgentWorkspace` bileşenini render eder; tüm veri/akış/araç katmanı **aynı kalır**.
- 1.3.0’da, test ve geri bildirim sonrası varsayılan `agent` yapılabilir; `classic` geri dönüş yolu olarak korunur.

Gerekçe: BYOK/streaming/tool-call/onay akışları yoğun test edilmiş kodlar; prototipin SEE görünümünü doğrudan `Terminal`/`InputBar` üzerine monte etmek regresyon riski taşır. Kabuk değişir, motor değişmez.

**Kapsam dışı (ilk sürüm):**
- Gerçek tarayıcı alt ajanı / video kayıtları (CSP `frame-src 'none'`).
- Yeni bir LLM protokolü veya zorunlu structured-output şeması.
- API anahtarı, keychain, proxy veya Rust tarafındaki streaming davranışı değişiklikleri.

**Koruma gereken mevcut davranışlar:** 5 dil (TR/EN/DE/FR/ES), yüksek kontrast modu, `Ctrl/Cmd+K`, `Ctrl+N`, `Ctrl+Tab`, `Shift+Tab` mod döngüsü, `Ctrl+F`, IME guard, onay kartları, snapshot/undo, keychain BYOK.

---

## 1. Prototip → mevcut kod eşleştirmesi

| Prototip öğesi | Mevcut karşılık | Yapılacak iş |
|---|---|---|
| Üstte `Workspace / Agent Manager` geçişi | `src/components/Titlebar.tsx` | Surface seçici eklenir; `useUISurfaceStore`’a bağlanır |
| Sol ikon rayı | Yok | Yeni `components/Rail.tsx`; mevcut dock sekmelerini açar |
| Oturum listesi | `components/Sidebar.tsx`, `store/session.ts` | Aynı bileşen yeni kabuğa taşınır; sahte “çalışıyor” rozeti gerçek `agentActivity`’den gelir |
| Sohbet akışı | `components/Terminal.tsx`, `MessageLine.tsx` | Yeni `TaskHeader`/`AgentTurn` sarmalayıcıları; render motoru korunur |
| Araç çağrı satırları | `components/ToolCallCard.tsx`, `useAgentActivity` | Aynı veriden kompakt satır görünümü |
| Diff kartı | `lib/engine/tools/patch`, `GitPanel` | Bekleyen patch + git diff’ten gerçek veri |
| Checkpoint | `lib/engine/tools/snapshot.ts` | Snapshot id/zamanı gerçeklerden gelir |
| Composer (model + mod rozetleri) | `InputBar.tsx`, `ModeSelector.tsx`, `ModelDropdown.tsx` | Mevcut bileşenler yeni görünümde yeniden kullanılır |
| Sağ dock: Artifacts/Changes/Browser/Terminal | `dock/RightDock.tsx`, `store/dock.ts`, `git/GitPanel.tsx` | `DockTab` genişletilir; yeni sekmeler eklenir |
| Agent Manager kartları | `store/agentActivity.ts`, `store/session.ts`, `lib/logger` | Yeni `AgentManager.tsx`; veri türetilir, sahte kart yok |
| Status bar | `StatusBar.tsx` | Sabit token/fiyat değil, `useSessionInsights` + gerçek model bilgisi |

**Kural:** Prototipteki hiçbir sabit metin/sayı üretime kopyalanmaz. Her sayı gerçek store/engine kaynağından gelir; her kullanıcı metni `lib/i18n` anahtarıdır.

---

## 2. Veri modeli ve kalıcılık

### 2.1 Yeni tipler (`src/types/index.ts`)

```ts
export type ArtifactKind = 'plan' | 'tasks' | 'walkthrough' | 'screenshot';

export interface ArtifactStep {
  id: string;
  textKey?: TranslationKey;   // i18n'li sabit adımlar
  text?: string;              // model üretimi serbest metin
  state: 'todo' | 'active' | 'done' | 'risk';
}

export interface Artifact {
  id: string;
  sessionId: string;
  kind: ArtifactKind;
  title: string;
  version: number;
  createdAt: number;
  updatedAt: number;
  /** İçerik session mesajında (markdown) veya workbook dosyasında. */
  contentRef?: { type: 'message' | 'file'; id: string; path?: string };
  steps?: ArtifactStep[];
  status: 'draft' | 'ready' | 'applied' | 'superseded';
}
```

`Session` içine opsiyonel `artifacts?: Artifact[]` ve `schemaVersion` alanı eklenir. **İlk fazda SQLite migration yoktur** — mevcut `sessions.data` JSON’u kullanılır; `sessionPersist.ts` migrasyonu ile eski oturumlar güvenli şekilde `artifacts: []` alır. Çok oturumlu Agent Manager sorguları gerekiirse 2. fazda `artifacts` tablosu eklenir (`src-tauri/src/lib.rs` migration dizisi + `lib/db.ts` CRUD). Bu kararı Faz 4 başında tekrar değerlendir.

### 2.2 UI tercihleri (`src/store/settings.ts`)

- `uiSurface: 'classic' | 'agent'` — persist edilir.
- `railCollapsed`, `sidebarCollapsed` — persist edilir; `dock.open/width/tab` zaten `useDockStore` içinde.
- `DockTab` genişletilir: `'git' | 'context' | 'history' | 'artifacts' | 'browser' | 'terminal'`.
- Eski `tab: 'git'` değeri korunur; yeni varsayılan yüzeyde `artifacts` açılır. Migrasyon/test: `store/dock.test.ts`, `store/settings.test.ts`.

### 2.3 Artifact üretimi (`src/lib/artifacts.ts` — yeni, saf modül)

- `parseArtifactsFromLines(lines: CommandLine[]): Artifact[]` — mevcut `update_plan`/plan çıktılarını ve markdown başlıklarını tanır.
- `buildWalkthrough(session, patches, snapshots): Artifact` — onaylanan patch’lerden ve snapshot’lardan özet üretir.
- `screenshotArtifact(dataUrl, label)` — yalnızca görsel referans; CSP `img-src self data: blob:` ile uyumlu.
- Modelden yeni JSON şeması istemez; mevcut araç çıktısı/mesajlar ayrıştırılır. Saf fonksiyonlar oldukları için `lib/artifacts.test.ts` kolayca yazılır.

---

## 3. Uygulama fazları

### Faz 0 — Altyapı ve güvenli geçiş (P0, S)

1. `src/store/uiSurface.ts` (yeni): yüzey, ray/sidebar/dock görünürlüğü, aktif sekme. `persist` + `*.test.ts`.
2. `src/lib/i18n/locales/tr.ts` kaynak sözlüğe ~60–80 yeni anahtar: `surface.*`, `rail.*`, `artifact.*`, `agentManager.*`, `composer.*`, `command.*`. Diğer 4 dile aynı anahtarlarla çeviri; anahtar bütünlüğünü kontrol eden test eklenir.
3. `src/styles/tokens.css` (yeni): prototipteki yüzey rampası mevcut `global.css` token’larıyla eşleştirilir; yeni token eklenirse `high-contrast.css` override’ı da yazılır.
4. `src/components/SettingsModal/AppearanceTab.tsx`: “Arayüz yüzeyi” seçimi (Klasik / Agent Workspace) ve açıklama metni.
5. `App.tsx`: koşullu kabuk — `classic` mevcut ağacı birebir render eder; `agent` yeni ağacı render eder. Hiçbir mevcut callback imzası değişmez.

**Çıkış kriteri:** `npm test`, `npm run build`; ayarlardan iki yüzey arasında geçiş yapılabiliyor, `classic` birebir eskisi gibi.

### Faz 1 — Kabuk ve etkileşimler (P0, M)

1. `src/components/AgentShell.tsx` (yeni): CSS grid kabuk (ray 52px / sidebar 272px / main / dock 340px), genişlik değişkenleri, `side-collapsed` / `dock-collapsed` durumları, 900×600 ve 1280×820 responsive davranışı.
2. `src/components/Rail.tsx` (yeni): ikonlar mevcut `components/icons.tsx` setinden; her ikon ilgili dock sekmesini `openAt` ile açar; tooltip’ler i18n’li.
3. `Titlebar.tsx`: surface switch, workspace pill (gerçek `useWorkspaceStore.root`), komut paleti tetikleyicisi. Prototipteki `⌘K` görünümü korunur.
4. `AgentShell` içinde `Sidebar`, `StatusBar`, `InputBar`, `Terminal` **mevcut hâlleriyle** kullanılır; yalnızca sarmalayıcı CSS eklenir.
5. Kısayollar: `Cmd/Ctrl+K` palet, `Cmd/Ctrl+B` sidebar, `Cmd/Ctrl+N` yeni oturum, `Shift+Tab` mod döngüsü. Mevcut global handler’larla çakışma kontrolü (`App.tsx` keydown) ve IME `isComposing` guard’ı korunur.
6. Komut paleti: `components/CommandPalette.tsx` (yeni); `COMMAND_SPECS` tek kaynak olmaya devam eder, sahte komut listesi kullanılmaz.

**Çıkış kriteri:** Paneller açılıp kapanıyor, kısayollar çalışıyor, 900×600’de taşma yok, odak tuzağı/Escape doğru.

### Faz 2 — Sohbet görünümü ve composer (P1, M)

1. `components/agent/TaskHeader.tsx` (yeni): oturum adı, gerçek agent modu, model, başlangıç zamanı, `sessionInsights` sayıları.
2. `components/agent/AgentTurn.tsx` (yeni): kullanıcı/assistant mesajları `MessageLine` üzerinden; `ModelDropdown` ve kopyala/yeniden dene aksiyonları korunur.
3. `components/agent/ArtifactCard.tsx` (yeni): plan artifact önizlemesi; tıklama `dock.openAt('artifacts')`.
4. `components/agent/ToolStream.tsx` (yeni): `useActiveAgentActivity()` ve `ToolCall` verisinden kompakt satırlar; spinner fazları `AgentActivityPhase` ile eşleşir.
5. `components/agent/DiffPreview.tsx` (yeni): `listPending()` + git diff’ten ilk ~12 satır; “İncele” `dock.openAt('changes')`, “Geri al” `undoLastPatch()`.
6. `components/agent/CheckpointBar.tsx` (yeni): `listSnapshots()` son kaydı; geri yükleme mevcut onay akışından geçer.
7. Composer: `InputBar` bileşeni korunur; etrafına prototipteki rozet satırı eklenir. Model seçimi `ModelDropdown`, mod `ModeSelector`, efor `EffortSelector` bileşenleri yeniden kullanılır. Sahte “14% context” yerine `useSessionInsights`/token sayacı.

**Çıkış kriteri:** Gerçek bir oturumda mesaj gönderme, streaming, iptal (`Ctrl+C`), onay ve retry bu görünümde sorunsuz; hiçbir mock metin görünmüyor.

### Faz 3 — Artifacts dock (P1, L)

1. `store/dock.ts`: `DockTab` genişletmesi + test. `RightDock.tsx`: sekme sırası Artifacts / Changes / Browser / Terminal / Git / Context / History (dar genişlikte yatay kaydırma).
2. `components/dock/ArtifactsPane.tsx` (yeni):
   - `ArtifactHeader` (başlık, sürüm çipleri `v1/v2` — gerçek `Artifact.version`)
   - `ArtifactProgress` (conic-gradient halka, gerçek adım oranı)
   - `ArtifactTaskList` (check toggle → `updateArtifactStep`, test)
   - `PlanDocument` (mesaj markdown’ından render; mevcut markdown renderer kullanılır)
   - `MediaGallery` (data/blob screenshot’lar)
   - `WalkthroughCard` (snapshot’lardan üretilen özet)
3. `components/dock/ChangesPane.tsx`: mevcut `GitPanel` + `GitDiff` bileşenlerini sarmalar; `applyPendingPatch` / `undoLastPatch` aksiyonları aynı kalır.
4. `components/dock/TerminalPane.tsx`: mevcut terminal log’unun salt-okunur özeti + canlı komut çıktısı; yeni shell başlatılmaz.
5. `components/dock/BrowserPane.tsx`: **sadece ekran görüntüsü** gösterimi (data/blob), adres çubuğu bilgi amaçlı. `frame-src 'none'` CSP’si değiştirilmez; gerçek iframe istenirse ayrı bir güvenlik kararı ve yalnızca `localhost:*` için `frame-src` istisnası gerekir.

**Çıkış kriteri:** Sekmeler kalıcılıkla açılıyor, plan adımları işaretlenebiliyor, Gerçek patch/snapshot/git verisi görünüyor, CSP değişmedi.

### Faz 4 — Agent Manager (P1, L)

1. `lib/agentManager.ts` (yeni, saf): `buildAgentCards(sessions, activities, approvals, insights)` — kartları oturumlardan türetir; koşu/inceleme/tamamlandı durumları gerçek veriden.
2. `components/AgentManager.tsx` (yeni):
   - Üstte filtreler: Tümü / Çalışıyor / İnceleme (sayılar gerçek).
   - `AgentCard` durumu: `useAgentActivity` fazı, ilerleme adımları, model, artifact sayısı, süre (`startedAt`).
   - Aksiyonlar: oturumu aç (`setActiveSession` + surface → workspace), iptal (`abort`), onay (`takeApproval` akışı), artifact incele (`openAt('artifacts')`).
   - `ActivityFeed`: `store/agentActivity` + `readAuditLog()` satırları; sahte saat/COMMAND yok.
3. Uzun oturumlarda kart listesi sanallaştırma yerine ilk 50 kart + “daha fazla göster” (yeni bağımlılık yok).

**Çıkış kriteri:** Aynı anda çalışan 2+ oturumda kartlar doğru güncelleniyor; eski turun geç temizliği yeni kartı bozmuyor (`runId` guard korunur).

### Faz 5 — Polish, erişilebilirlik, i18n (P2, M)

- Tüm yeni metinler 5 dilde; `tr.ts` kaynak, diğerleri parite testi.
- `prefers-reduced-motion` için spinner/shimmer/pulse devre dışı.
- Yüksek kontrast: `src/styles/high-contrast.css` yeni token override’ları.
- Odak sırası, `aria-label`, `role="tablist"`, `aria-live` (streaming), dialog focus trap (`hooks/useFocusTrap`).
- 900×600 / 1280×820 / 1600×1000 manuel görsel kontrol; prototip ekran görüntüleriyle karşılaştırma.
- Performans: `memo`, throttle (~50ms), uzun konuşmalarda sanallaştırma; `perfMark` noktaları korunur.

### Faz 6 — Dokümantasyon ve doğrulama (P2, S)

- `docs/ARCHITECTURE.md`: yeni kabuk, artifact veri modeli, yüzey flag’i, dock sekmeleri (zorunlu — kod değiştiğinde güncellenir).
- `docs/DEVLOG.md`: tarihli uygulama kaydı; `CHANGELOG.md` sürüm notu.
- `design/antigravity-ui.html` korunur; istenirse uygulama planı yanına kopyalanır.
- Komutlar: `npm test`, `npm run lint`, `npm run build`, `npm run format:check`, `npm run tauri dev` smoke test.

---

## 4. Yeni / değiştirilecek dosyalar (özet)

**Yeni:** `src/store/uiSurface.ts`, `src/lib/artifacts.ts`, `src/lib/agentManager.ts`, `src/styles/tokens.css`, `src/components/{Rail,AgentShell,CommandPalette}.tsx`, `src/components/agent/{TaskHeader,AgentTurn,ArtifactCard,ToolStream,DiffPreview,CheckpointBar}.tsx`, `src/components/dock/{ArtifactsPane,ChangesPane,TerminalPane,BrowserPane}.tsx`, `src/components/AgentManager.tsx` + ilgili `*.test.ts`.

**Değişir:** `src/App.tsx`, `src/components/Titlebar.tsx`, `src/components/Sidebar.tsx` (minimal), `src/components/StatusBar.tsx`, `src/components/InputBar.tsx` (sarmalayıcı uyumu), `src/components/dock/RightDock.tsx`, `src/components/SettingsModal/AppearanceTab.tsx`, `src/store/{settings,dock,sessionPersist}.ts`, `src/types/index.ts`, `src/lib/i18n/locales/*.ts`, `src/styles/global.css` + `high-contrast.css`, `docs/ARCHITECTURE.md`, `docs/DEVLOG.md`, `CHANGELOG.md`.

**Değişmez:** `src-tauri/src/keystore.rs`, provider/SSE katmanı, `useAgent`/`useStream` iç mantığı, onay/policy kuralları, `tauri.conf.json` CSP.

---

## 5. Test ve kabul kriterleri

**Birim testleri:** `uiSurface` store geçişleri, dock sekme migrasyonu, `parseArtifactsFromLines`, `buildWalkthrough`, `buildAgentCards`, i18n anahtar paritesi.

**Manuel senaryo:**
1. Ayarlardan Agent Workspace’e geç, oturum aç, mesaj gönder, streaming sırasında mod değiştir.
2. Onay bekleyen bir araç çalıştır → onay kartı yeni kabukta görünür ve `takeApproval` çalışır.
3. Plan artifact üret → sağ dock’ta açılır, görev işaretle, walkthrough kartını gör.
4. Patch uygula → Changes sekmesinde diff, Geri al → snapshot geri yükleme.
5. `Ctrl+K` paletten “Plan moduna geç” ve “Git panelini aç” komutlarını çalıştır.
6. 900×600’de panelleri daralt/aç; taşma veya odak kaybı yok.
7. Yüksek kontrast + İngilizce/Almanca/Fransızca/İspanyolca’da metin taşması yok.

**Kabul:** Prototipteki görsel dil korunur, fakat tüm veri gerçektir; `classic` yüzey regresyonsuz çalışır; `npm test/lint/build` temiz.

---

## 6. Riskler ve önlemler

| Risk | Önlem |
|---|---|
| Streaming sırasında yeni kabukta gereksiz render | `memo`, mevcut 50ms throttle, `uiSurface` değişiminde `App` callback kimliklerini koruma |
| Sahte veri sızması | Prototip metinleri plan dışında bırakılır; code review kontrol listesi |
| i18n eksikliği | `tr.ts` kaynak + parite testi, 5 dil zorunlu |
| CSP / iframe | Browser pane yalnızca görsel; iframe istisnası ayrı güvenlik kararı |
| Yüksek kontrast | Yeni token’lar `high-contrast.css` içinde override edilir |
| Mevcut kısayol çakışması | Tek merkezi keydown; `isComposing` guard; palet açıkken mod kısayolu pasif |
| Artifact şeması değişimi | `schemaVersion` + `sessionPersist` migrasyonu, eski oturumlar `artifacts: []` |
| Agent kartlarında geç temizlik | `runId` eşleşmesi korunur, `endAll` yalnız genel reset’te |
| Kullanıcı yeni yüzeyi beğenmez | `classic` opt-in/rollback yolu açık kalır |

---

## 7. Onay gereken üç karar

1. **Varsayılan yüzey:** `classic` (önerilen) mi, yoksa doğrudan `agent` mi?
2. **Browser pane kapsamı:** yalnızca ekran görüntüsü mü (önerilen), yoksa localhost iframe’i için CSP istisnası mı?
3. **Agent Manager veri kaynağı:** tüm oturumlar mı (önerilen), yoksa yalnızca aktif/çalışan oturumlar mı?

Bu üç karar onaylandıktan sonra Faz 0 doğrudan başlatılabilir. Uygulama için Plan modundan çıkıp Build/Implementation agent’a geçmek gerekiyor.
