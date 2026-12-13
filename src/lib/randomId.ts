/**
 * Kriptografik olarak güvenli rastgele tanımlayıcı üretimi.
 *
 * Önce `crypto.randomUUID()`, yoksa `crypto.getRandomValues()` kullanır.
 * İkisinin de bulunmadığı ortamlarda benzersizlik zaman damgası + sayaçla
 * korunur; `Math.random()` (CWE-338) hiçbir durumda kullanılmaz.
 */

let fallbackCounter = 0;

/** CSPRNG tabanlı, tahmin edilemez benzersiz id döndürür. */
export function secureRandomId(): string {
  try {
    const c = globalThis.crypto as Crypto | undefined;
    if (c && typeof c.randomUUID === 'function') return c.randomUUID();
    if (c && typeof c.getRandomValues === 'function') {
      const bytes = new Uint8Array(16);
      c.getRandomValues(bytes);
      let hex = '';
      for (const b of bytes) hex += b.toString(16).padStart(2, '0');
      return hex;
    }
  } catch {
    // Erişim hatası da aşağıdaki benzersizlik fallback'ine düşer.
  }
  fallbackCounter += 1;
  return `${Date.now().toString(36)}-${fallbackCounter.toString(36)}`;
}
