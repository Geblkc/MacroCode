Yeniden kullanılabilir React bileşenleri: terminal, giriş çubuğu, başlık çubuğu, sidebar, onay kartları, model seçiciler ve durum çubuğu.

Alt klasörler belirli alanlara ayrılmıştır (`git/`, `dock/`, `context/`, `acp/`, `SettingsModal/`). Yeni bileşen tek sorumluluk taşımalı; sabit metinler i18n anahtarı olmalı, stiller `src/styles/` içinde tanımlanmalıdır.

Komut kademesi arayüzü: composer'da gösterilmez — tek kontrol noktası Ayarlar → Gelişmiş'teki `Segmented` alanıdır (`SettingsModal/AdvancedTab.tsx`, `id="setting-commandPolicy"`). `ApprovalCard.tsx` `lockedReason` verildiğinde kilitli durumu gösterir (Onayla `disabled`) — gerekçe `engine/commandPolicy.ts` → `commandPolicyLockReason` ile `Terminal.tsx` tarafından hesaplanır.

Kapsam (scope) kuralı: `Sidebar` yalnız **açık projenin aktif oturumlarını**
listeler (`lib/sidebarRows.ts → activeSessionsOfProject`). Kapsam dışı
sohbetler silinmez; Oturum geçmişi panelinden (kapsam filtresi ·
"klasörüyle aç" · "bu klasöre taşı") erişilir. Klasör değişimi App'in tek
yolundan (`/root` → `applyRoot` + `ensureActiveForScope`) geçer; Sidebar'ın
proje satırı Titlebar ile aynı `onRootCommand` köprüsünü kullanır.

Sidebar satır düzeni: proje satırı (ad → proje menüsü, `>` oku → listeyi
aç/kapa) + altında yalnız oturum **isimleri**. Arama, tarih grupları ve
model/mesaj meta satırı yoktur; tüm eylemler satırın `⋯` menüsündedir
(`SessionRow` + `RowMenu`). Arşivli oturumlar listede görünmez — geri yükleme
Oturum geçmişi panelindedir. Ayrıntı: `docs/WORKSPACE-SCOPE-PLAN.md`.
