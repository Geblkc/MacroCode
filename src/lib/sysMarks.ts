/**
 * Sistem satırı işaretlerinin **sunum** temizliği.
 *
 * Neden ayrı modül: işaret (`///`) hem üretim (araç çıktısı, i18n anahtarları,
 * komut çıktıları) hem de görünüm katmanında geçiyor. Kaldırma işlemi bilinçli
 * olarak **yalnız ekranda** yapılır:
 *
 * - Kayıt (SQLite), i18n anahtarları ve `turns.ts` ayrıştırıcıları işareti
 *   taşımaya devam eder → eski oturumlar ve testler bozulmaz.
 * - Modelin gördüğü bağlam değişmez (bu modül oraya hiç girmez).
 *
 * Saf fonksiyonlardır: React/store bağımlılığı yok.
 */

/** Satır başındaki sistem işareti (`///`, `✗`, `!`) ve ardından gelen boşluk. */
const SYS_MARK_RE = /^(\/\/\/|✗|!)\s*/;

/** Satır başındaki işaretsiz `///` (çok satırlı blok satırları için). */
const BARE_SLASH_RE = /^\/\/\/ ?/;

/**
 * Sistem satırı gövdesinden görsel `///` işaretini ayıklar.
 *
 * Tek satır: baştaki işaret (ve varsa `✗` / `!`) silinir.
 *
 * Çok satır: iki farklı kaynak ayırt edilir.
 * 1. **Komut çıktıları** (`summarizeWorkspace`, `/files` gibi) her satırı `///`
 *    ile üretir. Burada işaret yalnız süs; hepsi silinmeli — yoksa geri kalan
 *    satırlar ekranda `///` olarak kalır.
 * 2. **Araç önizlemeleri** (`tool_preview`) ham araç çıktısını taşır. O çıktıda
 *    `///` gerçek içerik olabilir (Rust/TS doc-comment satırları) ve silinmesi
 *    kodu bozar.
 *
 * Ayrım: blok **homojen** mi (boş satırlar hariç tüm satırlar `///` ile
 * başlıyor) — öyleyse süs kabul edilip temizlenir; değilse yalnız ilk satır
 * işareti silinir, gerisi olduğu gibi korunur.
 */
export function stripSysMarks(content: string): string {
  const lines = content.split('\n');
  const first = lines[0].replace(SYS_MARK_RE, '');
  if (lines.length === 1) return first;

  const rest = lines.slice(1);
  const homogeneous = rest.every((l) => l.trim() === '' || l.startsWith('///'));
  if (!homogeneous) return [first, ...rest].join('\n');

  return [first, ...rest.map((l) => l.replace(BARE_SLASH_RE, ''))].join('\n');
}
