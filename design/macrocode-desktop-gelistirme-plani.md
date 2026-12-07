# MacroCode Desktop — Mockup'ı Üretime Alma Planı

> Referans tasarım: `design/macrocode-desktop.html`
> Hedef: Mevcut Tauri v2 + React uygulamasını mockup'ın görsel diline yaklaştırmak.
> Yaklaşım: Sıfırdan yazım değil, mevcut bileşenleri koruyan kademeli delta.

## Özet

Kod tabanında `Titlebar`, `Rail`, `Sidebar`, `Terminal`, `InputBar`, `RightDock`,
`AgentManager` ve `components/agent/*` bileşenleri zaten mevcut. Bu plan; görsel
hizalama, eksik etkileşimler, gerçek veri bağlantısı ve kalite kontrollerine
odaklanır.

**Tahmini toplam süre:** 6–8 iş günü.

---

## Faz 0 — Mevcut durumla fark analizi (0,5 gün)

- Uygulamayı 1600 / 1280 / 1024 / 900 px genişliklerde, sohbet ve Ajanlar
  görünümünde, dock açık/kapalı olarak kaydet.
- Mockup ile yan yana karşılaştırma tablosu çıkar: token, ölçü, boşluk,
  tipografi, ikon, durum rengi, metin.
- Bilinçli sapmaları netleştir:
  - Mockup'taki sahte pencere çerçevesi üretime taşınmayacak; native Tauri
    penceresi kullanılacak.
  - Sahte mock veri yerine store verileri ve gerçek boş durumlar gösterilecek.
  - Mockup'ta olmayan **Tarayıcı** sekmesi mevcut üründe kalacak.
  - Ayarlar modalı ve ayrı sayfalar kapsam dışı.
- **Çıktı:** kararlaştırılmış "al / uyarla / atla" listesi.

---

## Faz 1 — Temel ve token hizalaması (1 gün)

**Dosyalar:** `src/styles/global.css`, `src/styles/shell.css`,
`src/lib/i18n/locales/*`

- Mockup'taki ölçü/tipografi tokenlarının mevcut karşılıklarını doğrula;
  eksikse yalnızca gerekli tokenları ekle.
- Grid satır yüksekliğini `minmax(0, 1fr)` ile garanti altına al; taşma ve
  composer'ın kaybolması riskini kapat.
- Dock sekme genişliklerini 1280 px'te taşmayacak şekilde ayarla; dar ekran
  için kısa etiket stratejisi belirle.
- Yeni görünen tüm metinler i18n üzerinden gelsin; sabit Türkçe metin
  eklenmesin.
- **Çıktı:** görsel olarak nötr, mevcut davranışı bozmayan temel.

---

## Faz 2 — Kabuk: Titlebar, Rail, Sidebar (1,5 gün)

**Dosyalar:** `src/components/Titlebar.tsx`, `Rail.tsx`, `Sidebar.tsx`,
`src/styles/shell.css`

- Titlebar'da marka, oturum adı, ayırıcı ve workspace chip hizasını mockup'a
  yaklaştır; native pencere kontrollerini koru.
- Rail'de aktif accent çizgisi, tooltip, görev noktası ve alt grup düzenini
  hizala; davranış aynı kalsın (`toggleAt`, `onViewChange`).
- Sidebar'da aktif satır, hover aksiyonları, zaman/model meta satırı ve alt
  ikon şeridini düzenle.
- Mevcut scope chip'i ve resize tutamacını koru; mockup'ta görünmüyor diye
  işlevsizleştirme.
- Kenar çubuğu daraltma durumu `settings.sidebarCollapsed` üzerinden kalıcı
  kalsın.
- **Çıktı:** kabuk, 900–1600 px aralığında tutarlı.

---

## Faz 3 — Sohbet yüzeyi ve composer (2 gün)

**Dosyalar:** `src/components/Terminal.tsx`, `InputBar.tsx`,
`src/components/agent/*`, `src/styles/turn.css`, `message.css`, `markdown.css`

- Görev başlığı chip'lerini gerçek durumla besle: mod, model, branch, dosya
  sayısı, onay sayısı.
- Kullanıcı/ajan turu, düşünme bloğu, araç akışı, diff kartı ve checkpoint
  görünümünü mockup ölçülerine getir.
- Composer'da mod chip'i, model chip'i, görsel ekleme ve gönder düzenini
  hizala.
- Alt bilgi satırındaki bağlam/token/maliyet verisini mevcut `pricing` ve
  oturum istatistiklerinden üret; ikinci bir kaynak oluşturma.
- Konuşma içi aramayı mockup görünümüne yaklaştır; mevcut `search.ts` ve
  `Ctrl+F` mantığını koru.
- Slash menüsü ve model seçiciyi yeniden yazma; mevcut `commands.ts` ve
  `ModelDropdown` altyapısını stil/hiza olarak uyarla.
- Streaming sırasında gereksiz render'ları azalt; mevcut memoizasyon
  davranışını bozma.
- **Çıktı:** mockup'taki sohbet deneyiminin gerçek veriyle çalışan hali.

---

## Faz 4 — Sağ dock (2 gün)

**Dosyalar:** `src/components/dock/RightDock.tsx`, `ArtifactsPane.tsx`,
`TerminalPane.tsx`, `src/components/context/*`, `src/components/git/*`,
`src/styles/dock.css`, `artifacts.css`, `context.css`, `git.css`

- Sekme sırası ve görünürlüğü: Artifacts, Changes, Terminal, Bağlam, Özet,
  Geçmiş; Tarayıcı sekmesi için yer/karar.
- Artifacts: görev ilerlemesi, değişen dosyalar, snapshot, ekler bölümlerini
  gerçek veriyle düzenle.
- Changes: branch çubuğu, dosya listesi, stage/commit kutusu; onay akışını
  koru.
- Terminal: salt okunur çıktı görünümünü netleştir; komut/çıktı hiyerarşisini
  düzelt.
- Bağlam: canlı araç akışı ve run geçmişi kartlarını hizala.
- Özet: token, maliyet, bağlam, model ve çalışma bilgilerini tek bakışta
  göster.
- Geçmiş: arama, filtre ve geri yükleme/silme aksiyonlarını koru.
- Dock genişlik ayarı, kapanma ve yeniden açılma davranışı bozulmasın.
- **Çıktı:** altı sekme 1280 px'te taşmadan kullanılabilir.

---

## Faz 5 — Ajan Yöneticisi (1 gün)

**Dosyalar:** `src/components/AgentManager.tsx`,
`src/styles/agent-manager.css`, `src/store/agentActivity.ts`

- Kartları gerçek ajan aktiviteleriyle besle: durum, model/sağlayıcı, branch,
  adım ilerlemesi, dosya ve mesaj sayısı.
- Filtreleri gerçek sayılarla çalıştır.
- Durdur / Aç / İncele aksiyonlarını mevcut `abortSession`, `onOpenSession`,
  `onInspectArtifacts` akışlarına bağla.
- Boş durum ve yükleniyor durumunu ekle.
- **Çıktı:** mockup'taki kart düzeni, gerçek aktivite verisiyle.

---

## Faz 6 — Kalite ve kabul (1,5 gün)

- **Erişilebilirlik:** odak halkaları, `aria-pressed` / `aria-selected`,
  klavye ile menü kullanımı, `prefers-reduced-motion`.
- **Duyarlılık:** 1600, 1280, 1024, 900 px; dock açık/kapalı; sidebar
  daraltılmış.
- **Tema:** yüksek kontrast modu ve farklı font ölçekleri.
- **Test:** değişen saf mantık için `*.test.ts`; `npm test`, `npm run build`,
  `npm run tauri dev` ile duman testi.
- **Dokümantasyon:** yerleşim veya davranış değişirse
  `docs/ARCHITECTURE.md` güncelle.

### Kabul kriterleri

- Mockup'ın ana bölgeleriyle görsel parite.
- Tüm metinler i18n üzerinden.
- Butonların tamamı gerçek işlev görüyor; ölü mock aksiyon yok.
- Streaming, oturum kalıcılığı ve dock tercihleri regresyona uğramamış.

---

## Riskler ve önlemler

| Risk | Önlem |
|---|---|
| Mockup CSS'ini olduğu gibi taşımak çakışma yaratır | Sınıf adlarını mevcut yapıya uyarla (`.active` / `.is-active` farkı) |
| 7 dock sekmesi dar ekranda taşar | 1280 px için kısa etiket + ölçülmüş padding |
| Sahte veri bağımlılığı | Her panelde store verisi + boş durum |
| Streaming'de performans düşüşü | Render profili, memoizasyon ve delta testleri |
| Native pencere ile mockup farkı | Bilinçli sapma olarak dokümante et |

---

## Önerilen iş sırası

1. Faz 1 (temel) → Faz 2 (kabuk)
2. Faz 3 (sohbet) → Faz 4 (dock)
3. Faz 5 (ajanlar) → Faz 6 (kalite)

Her faz sonunda `npm test` + `npm run build` çalıştırılmalı; görsel değişiklikler
1600 / 1280 / 900 px ekran görüntüleriyle kontrol edilmelidir.
