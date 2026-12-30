/**
 * Headless CLI ağ politikası.
 *
 * - Yalnızca `baseUrl` origin'ine istek gider; başka hosta gitmez.
 * - Yönlendirmeler (3xx) hata sayılır — `redirect: 'manual'` + 3xx kontrolü.
 * - API anahtarı yalnızca aynı origin'e gönderilir.
 * - `offline` bayrağı varsayılan `true`'dur; dış servis (models.dev, updater)
 *   çağrıları CLI paketinde hiç bulunmaz.
 */

export class NetworkPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NetworkPolicyError';
  }
}

export function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/**
 * Yalnızca verilen origin'e izin veren `fetch` sarmalayıcısı üretir.
 * Yönlendirme yanıtları (3xx) hata olarak fırlatılır.
 */
export function createGuardedFetch(allowedOrigin: string, inner?: typeof fetch): typeof fetch {
  const realFetch = inner ?? globalThis.fetch;
  const guarded = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const origin = originOf(url);
    if (!origin) throw new NetworkPolicyError(`geçersiz istek adresi: ${url}`);
    if (origin !== allowedOrigin) {
      throw new NetworkPolicyError(`ağ politikası: izin verilmeyen origin ${origin}`);
    }
    const res = await realFetch(url, { ...init, redirect: 'manual' });
    if (res.status >= 300 && res.status < 400) {
      throw new NetworkPolicyError(`ağ politikası: yönlendirme reddedildi (${res.status})`);
    }
    return res;
  };
  return guarded as typeof fetch;
}
