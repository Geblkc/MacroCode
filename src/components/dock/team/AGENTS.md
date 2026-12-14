Takım pane'i (`TeamPane.tsx`) — sağ dock'un Takım sekmesi.

Ekip kurulumu (ajan kartları, accordion form) ve canlı koşu durumu tek panelde birleşir. `TeamSetupModal` kaldırıldı; form mantığı (draft/patch/doğrulamalar) buraya taşındı. Motor mantığı `lib/engine/team.ts`'te değişmedi.

Kompakt izleme şeridi `components/TeamBar.tsx`'tedir; boş ekipte render edilmez.

**Yazma izni onay moduna bağlıdır ama kaydetmeyi engellemez:** `manual` modda koordinatörün `delegate` çağrısı onay kartına düşer ve kullanıcının onayı yazma izni sayılır; `auto-read` (salt-okunur keşif) modunda worker sessizce salt-okunura düşer (hata değil) ve panelde `team.writeAutoReadNote` bilgi notu gösterilir. Kural tek kaynakta: `lib/engine/team.ts` → `workerWriteAllowed` / `workerEffectiveMode`. Panel karar mantığını kopyalamaz.
