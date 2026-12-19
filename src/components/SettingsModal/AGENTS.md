Ayarlar penceresinin sekmeleri (Genel, sağlayıcılar, modeller, parametreler, sohbet, MCP, ACP, gelişmiş, hakkında) ve yardımcı modülleri.

Soldaki arama yalnızca sekme etiketini değil ayarları da arar (`search.ts` dizini); sonuç tıklanınca ilgili sekme açılır ve hedef alan vurgulanır. Sekme rayı klavye ile gezilir ve son açık sekme hatırlanır.

Görünüm sekmesindeki "Sağ panel" bölümü sağ dock sekmelerini açar/kapatır (`Draft.hiddenDockTabs` → `useSettingsStore.setHiddenDockTabs`).

Sekmeler `tabs.test.ts`, arama `search.test.ts` ile test edilir. Yeni ayar eklerken `store/settings.ts`, `types.ts` içindeki `TAB_FIELDS`, `search.ts` dizini, ilgili i18n anahtarları ve testler birlikte güncellenmelidir; API anahtarları yalnızca keychain'de saklanır.
