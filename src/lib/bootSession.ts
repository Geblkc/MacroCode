/**
 * Açılış (boot) sırasında **kullanıcı seçimi koruması** — saf karar yardımcıları.
 *
 * Sorun: Zustand `persist` localStorage'dan **senkron** hidrate olur; bu yüzden
 * Sidebar ilk boyamada eski oturumları listeler ve kullanıcı oturum değiştirebilir.
 * Boot ise asenkron ilerler (`loadFromStore`, katalog yenilemeleri, DB okuma).
 * Boot tamamlandığında yaptığı iki yazma kullanıcının seçimini ezer:
 *  1. `loadSessionsFromDb` → `setState({ sessions, activeSessionId })`
 *  2. `createBootSession()` → taze boş oturumu **koşulsuz** aktif yapar
 *
 * Sonuç: kullanıcı tıkladığı oturuma geçemez ("oturumlar değişmiyor"), bir an
 * sonra kendini yeni boş sohbette bulur.
 *
 * Kural: boot, aktif oturum **hâlâ açılıştaki değerde** ise seçim sahibidir;
 * kullanıcı arada başka bir oturuma geçtiyse boot bu seçime dokunmaz.
 *
 * Saf fonksiyon: React/store bağımlılığı yok → doğrudan test edilir.
 */

/** Açılış anındaki aktif oturum kimliği. */
export type BootActiveId = string | null;

/**
 * Boot aktif oturumun sahibi mi?
 *
 * `true` → kimse seçim değiştirmedi; boot DB anlık görüntüsünü uygulayabilir
 * ve taze açılış oturumu açabilir.
 * `false` → kullanıcı boot sırasında bir oturuma geçti; boot yazmamalı.
 */
export function bootOwnsSelection(
  bootActiveId: BootActiveId,
  currentActiveId: BootActiveId,
): boolean {
  return currentActiveId === bootActiveId;
}

/**
 * DB anlık görüntüsü uygulandıktan sonra aktif oturum ne olmalı?
 *
 * - Kullanıcı seçim değiştirmediyse: DB'nin aktif oturumu (kalıcılık önceliği).
 * - Kullanıcı arada bir oturuma geçtiyse: o seçim korunur (DB onu ezmez).
 *
 * Saf: yalnız kimliklerle karar verir.
 */
export function resolveBootActiveAfterDb(
  bootActiveId: BootActiveId,
  currentActiveId: BootActiveId,
  dbActiveId: BootActiveId,
): BootActiveId {
  return bootOwnsSelection(bootActiveId, currentActiveId) ? dbActiveId : currentActiveId;
}

/**
 * DB anlık görüntüsü uygulanmalı mı?
 *
 * Tazelik karşılaştırması (SQLite > localStorage) korunur; tek istisna:
 * kullanıcı boot sırasında **DB'de olmayan** bir oturumu seçtiyse (ör. yalnız
 * localStorage'da kalmış sohbet) anlık görüntü o oturumu listeden düşürüp
 * seçimi bozardı. Bu durumda liste ezilmez.
 *
 * Saf: yalnız kimliklerle karar verir.
 */
export function shouldApplyDbSnapshot(args: {
  bootActiveId: BootActiveId;
  currentActiveId: BootActiveId;
  dbSessionIds: readonly string[];
  dbFreshEnough: boolean;
}): boolean {
  if (!args.dbFreshEnough) return false;
  if (bootOwnsSelection(args.bootActiveId, args.currentActiveId)) return true;
  if (!args.currentActiveId) return true;
  return args.dbSessionIds.includes(args.currentActiveId);
}
