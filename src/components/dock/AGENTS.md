Sağ dock bileşeni (`RightDock.tsx`). Git paneli, bağlam paneli, ACP ajan paneli (`acp/AcpPane.tsx`) ve benzeri yan panellerin yerleşimini yönetir.

Dock açık/kapalı durumu `store/dock.ts` içinde; yeni panel eklerken bu store ve `styles/dock.css` birlikte güncellenmelidir.

Sekme listesi tek kaynaktan gelir: `store/dock.ts` → `DOCK_TABS` (sıra), `DOCK_TAB_META` (etiket anahtarları). Ayarlar → Görünüm'deki "Sağ panel" bölümü `store/settings.ts` içindeki `hiddenDockTabs` üzerinden sekmeleri gizler/açar; `RightDock` ve `Rail` yalnız `visibleDockTabs()` sonucunu çizer, gizli aktif sekme `resolveDockTab()` ile ilk görünür sekmeye düşer. Tüm sekmeler gizliyse panel boş kalmaz, ayarları açmaya yönlendiren bir bilgi gösterir.
