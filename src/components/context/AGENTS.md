Bağlam ve genel bakış paneli bileşenleri. Bağlam sekmesi agent'ın canlı araç akışını, Genel bakış sekmesi oturumun token/maliyet/görev/dosya özetini gösterir.

- `ContextPanel.tsx` — Bağlam sekmesi: oturum başlığı + canlı akış.
- `LiveRun.tsx` — şu an satırı, tick şeridi, feed ve tur özeti.
- `LiveNow.tsx` — aşama + hedef + tur süresi; saniyelik sayaç yalnız burada.
- `ToolFeed.tsx` — şerit filtresi, ardışık olay gruplama, satır eylemleri.
- `OverviewPanel.tsx` — Genel bakış sekmesi: kullanım, görevler ve değişen dosyalar.
- `UsageDetails.tsx` — token/maliyet/model kırılımı; Bağlam'da kapalı, Genel bakış'ta açık başlar.
- `TasksSection.tsx` — görev listesi ve ilerleme.
- `FilesSection.tsx` — agent'ın değiştirdiği dosyalar; yol tıklanınca kopyalanır.

Türetim mantığı `lib/sessionInsights.ts` içindedir (`collectToolEvents`, `buildTurnSummaries`, `describeTarget`); bileşenlerde yalnız sunum ve yerel filtre state'i tutulur. Panel verisi `useSessionInsights` üzerinden gelir; canlı araç bilgisi `useAgentActivityStore`'dan okunur.
