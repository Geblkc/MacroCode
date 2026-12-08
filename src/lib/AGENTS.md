Frontend'in iş mantığı katmanı: veritabanı, komutlar, markdown, arama, fiyatlama, toast, güncelleme ve workspace yardımcıları.

Alt klasörler (`engine/`, `git/`, `i18n/`, `providers/`) alan bazında ayrılmıştır. Her modülün yanında test dosyası bulunur; yeni yardımcı fonksiyon eklerken testini de yaz.

`sysMarks.ts` sistem satırlarındaki `///` işaretini **yalnız sunum için** ayıklar; kayıt (SQLite), i18n anahtarları ve `turns.ts` ayrıştırıcıları işareti taşımaya devam eder. Ekranda görünmesin diye üretim katmanını değiştirme — ayrıştırıcılar ve eski oturumlar bozulur.
