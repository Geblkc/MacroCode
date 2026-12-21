/**
 * Açılış splash denetleyicisi.
 *
 * Splash `index.html` içinde React kökünün dışında statik olarak durur ve
 * ilk karede boyanır. Uygulama arka planda boot olurken bu modül:
 *  - en az `SPLASH_MIN_MS` (3.5 sn) görünür kalır,
 *  - boot bitmeden (`markBootReady`) kalkmaz,
 *  - `SPLASH_MAX_MS` (12 sn) sonunda boot takılsa bile kalkar (sonsuz splash yok).
 *
 * Süre başlangıcı `initSplash()` çağrısıdır (`main.tsx`, React render öncesi).
 */

/** Splash'in en az görünür kalma süresi (ms). */
export const SPLASH_MIN_MS = 3500;
/** Splash'in en fazla görünür kalma süresi (ms) — boot takılırsa güvenlik ağı. */
export const SPLASH_MAX_MS = 12000;
/** Fade-out süresi (ms) — index.html `#splash` transition ile eşleşir. */
export const SPLASH_FADE_MS = 350;

export type SplashDismissReason = 'booted' | 'timeout';

/**
 * Splash kaldırılmalı mı? Saf karar fonksiyonu (test edilebilir).
 *  - boot bittiyse ve en az `SPLASH_MIN_MS` geçtiyse → 'booted'
 *  - boot bitmediyse ama `SPLASH_MAX_MS` dolduysa → 'timeout'
 *  - aksi halde → null (görünmeye devam et)
 */
export function splashDismissReason(
  elapsedMs: number,
  booted: boolean,
): SplashDismissReason | null {
  if (booted && elapsedMs >= SPLASH_MIN_MS) return 'booted';
  if (elapsedMs >= SPLASH_MAX_MS) return 'timeout';
  return null;
}

let startedAt = 0;
let booted = false;
let dismissed = false;
let checkTimer: ReturnType<typeof setTimeout> | null = null;

function elapsed(): number {
  return performance.now() - startedAt;
}

function dismissSplash(): void {
  if (dismissed) return;
  dismissed = true;
  if (checkTimer !== null) {
    clearTimeout(checkTimer);
    checkTimer = null;
  }
  if (typeof document === 'undefined') return;
  const el = document.getElementById('splash');
  if (!el) return;
  el.classList.add('splash--hide');
  el.setAttribute('aria-hidden', 'true');
  // Fade bitince DOM'dan kaldır; artık hiçbir maliyeti/katmanı kalmaz.
  setTimeout(() => el.remove(), SPLASH_FADE_MS + 50);
}

function checkSplash(): void {
  checkTimer = null;
  if (dismissed) return;
  const reason = splashDismissReason(elapsed(), booted);
  if (reason) {
    dismissSplash();
    return;
  }
  scheduleCheck();
}

function scheduleCheck(): void {
  if (checkTimer !== null) clearTimeout(checkTimer);
  const now = elapsed();
  // boot bittiyse yalnızca minimum sürenin dolmasını bekle; bitmediyse
  // güvenlik üst sınırına kadar bekle (markBootReady daha erken uyandırır).
  const target = booted ? SPLASH_MIN_MS : SPLASH_MAX_MS;
  checkTimer = setTimeout(checkSplash, Math.max(0, target - now));
}

/** main.tsx'te React render öncesi bir kez çağrılır. */
export function initSplash(): void {
  if (startedAt !== 0) return;
  startedAt = performance.now();
  scheduleCheck();
}

/** Uygulama boot'u tamamlandığında (veya hata ekranına düşüldüğünde) çağrılır. */
export function markBootReady(): void {
  if (booted) return;
  booted = true;
  if (startedAt === 0) return; // init edilmediyse yapılacak iş yok
  if (dismissed) return;
  scheduleCheck();
}
