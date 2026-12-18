Yeniden kullanılabilir React bileşenleri: terminal, giriş çubuğu, başlık çubuğu, sidebar, onay kartları, model seçiciler ve durum çubuğu.

Alt klasörler belirli alanlara ayrılmıştır (`git/`, `dock/`, `context/`, `acp/`, `SettingsModal/`). Yeni bileşen tek sorumluluk taşımalı; sabit metinler i18n anahtarı olmalı, stiller `src/styles/` içinde tanımlanmalıdır.

Kapsam (scope) kuralı: `Sidebar` yalnız **açık klasörün** oturumlarını listeler
(`selectSummariesInScope`); kapsam dışı sohbetler silinmez, "N sohbet başka
klasörde" ipucu ve Oturum geçmişi paneli (kapsam filtresi · "klasörüyle aç" ·
"bu klasöre taşı") üzerinden erişilir. Klasör değişimi App'in tek yolundan
(`ensureActiveForScope`) geçer. Ayrıntı: `docs/WORKSPACE-SCOPE-PLAN.md`.
