Takım pane'i (`TeamPane.tsx`) — sağ dock'un Takım sekmesi.

Ekip kurulumu (ajan kartları, accordion form) ve canlı koşu durumu tek panelde birleşir. `TeamSetupModal` kaldırıldı; form mantığı (draft/patch/doğrulamalar) buraya taşındı. Motor mantığı `lib/engine/team.ts`'te değişmedi.

Kompakt izleme şeridi `components/TeamBar.tsx`'tedir; boş ekipte render edilmez.
