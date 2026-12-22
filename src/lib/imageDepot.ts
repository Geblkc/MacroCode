/**
 * Faz 8 (P2-14) — görsel deposu: data URL'ler oturum kaydından **ayrılır**.
 *
 * Sorun: ekli görseller mesajın `images` alanında tam data URL olarak
 * duruyordu (JPEG başına ~200–400 KB). Zustand `persist` her oturum
 * yazımında (debounce'lı da olsa) tüm transkripti serialize ederken bu
 * base64 yükü de kopyalıyordu; birkaç ekli sohbet localStorage'ın ~5 MB
 * kotasını doldurup **tüm** oturum kaydını düşürüyordu.
 *
 * Çözüm: içerik-adresli (content-addressed) ayrı bir depo.
 *  - `put(dataUrl)` → `img:<hash>` referansı; data URL depoda kendi
 *    anahtarında (`macrocode-image:<hash>`) tutulur.
 *  - Oturum kaydı yalnız kısa referansı taşır (`images: ['img:abc123']`).
 *  - Hidrasyonda (`resolve`) referans data URL'ye geri çözülür; bellek içi
 *    `Message.images` sözleşmesi (data URL) **değişmez** → sağlayıcı/mesaj
 *    kodunda hiçbir değişiklik gerekmez.
 *  - Depo kendi bütçesiyle (LRU) sınırlıdır: kota dolunca en eski görsel
 *    düşer; oturum metni asla görsel yüzünden kaybolmaz. Düşen görsel
 *    hidrasyonda sessizce atlanır (mesaj metni kalır).
 */
import { logInfo } from './logger';

/** Referans öneki — data URL ile karışmaması için (`data:` değil). */
export const IMAGE_REF_PREFIX = 'img:';

/** Depo anahtarı öneki. */
const KEY_PREFIX = 'macrocode-image:';

/** LRU sırası (en eski başta) — tek anahtar. */
const INDEX_KEY = 'macrocode-image-index';

/** Depo bütçesi (ham data URL uzunluğu toplamı, karakter). */
export const IMAGE_DEPOT_BUDGET = 2_500_000;

/** Bu süreçte yazılmış (veya okunmuş) görsel kimlikleri — tekrar `getItem` yok. */
const known = new Set<string>();

function storage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

/** Referans mı? (data URL değil) */
export function isImageRef(value: string): boolean {
  return value.startsWith(IMAGE_REF_PREFIX);
}

/**
 * İçerik-adresli kimlik (SAF). FNV-1a 32-bit + uzunluk karışımı — aynı data
 * URL aynı referansı üretir, farklı içerik neredeyse kesin farklı.
 */
export function imageId(dataUrl: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < dataUrl.length; i++) {
    h ^= dataUrl.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `${IMAGE_REF_PREFIX}${h.toString(36)}${dataUrl.length.toString(36)}`;
}

/**
 * `dataUrl → id` önbelleği (bounded LRU).
 *
 * `partialize` her `set()`'te (streaming'de saniyede onlarca kez) çağrılır ve
 * tüm mesajların `images` alanına dokunur. Hash'i her seferinde 300 KB'lık
 * base64 üzerinde yeniden hesaplamak bu yolu O(görsel boyu × delta) yapardı;
 * önbellek sayesinde ilk turdan sonra yalnız Map sorgusu kalır. Anahtar
 * data URL'in kendisidir — mesaj zaten onu bellekte tuttuğu için ek sızıntı yok.
 */
const idCache = new Map<string, string>();
const ID_CACHE_MAX = 256;

function cachedImageId(dataUrl: string): string {
  const hit = idCache.get(dataUrl);
  if (hit) return hit;
  const id = imageId(dataUrl);
  if (idCache.size >= ID_CACHE_MAX) {
    const oldest = idCache.keys().next().value;
    if (oldest !== undefined) idCache.delete(oldest);
  }
  idCache.set(dataUrl, id);
  return id;
}

function readIndex(raw: Storage): string[] {
  try {
    const text = raw.getItem(INDEX_KEY);
    if (!text) return [];
    const parsed = JSON.parse(text) as unknown;
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function writeIndex(raw: Storage, ids: string[]): void {
  try {
    raw.setItem(INDEX_KEY, JSON.stringify(ids));
  } catch {
    // Kota doldu: indeks yazılamazsa sıralama kaybolur, veri yine okunur.
  }
}

/**
 * Görseli depoya yazar ve referansını döner. Depo kotası doluysa en eski
 * görseller düşürülür; yazma yine de başarısız olursa data URL **olduğu gibi**
 * döner (çağıran onu mesajda tutar — veri kaybı yok).
 */
export function putImage(dataUrl: string): string {
  if (isImageRef(dataUrl)) return dataUrl;
  const raw = storage();
  const id = cachedImageId(dataUrl);
  if (!raw) return dataUrl;
  // Zaten yazılmış: `known` bellek-içi işaret — **hiç okuma/yazma yok**.
  // (Bu yol akış sırasında her `set()` için çağrılır; saf Set sorgusu şart.)
  if (known.has(id)) return id;
  const key = KEY_PREFIX + id.slice(IMAGE_REF_PREFIX.length);
  // Bütçe aşımı: en eski kayıtlardan düşür (ölçüm yalnız bilinen boyutlarla).
  const idx = readIndex(raw);
  let total = 0;
  for (const existing of idx) {
    const size = raw.getItem(KEY_PREFIX + existing.slice(IMAGE_REF_PREFIX.length))?.length ?? 0;
    total += size;
  }
  while (idx.length > 0 && total + dataUrl.length > IMAGE_DEPOT_BUDGET) {
    const oldest = idx.shift()!;
    const oldestKey = KEY_PREFIX + oldest.slice(IMAGE_REF_PREFIX.length);
    total -= raw.getItem(oldestKey)?.length ?? 0;
    try {
      raw.removeItem(oldestKey);
    } catch {
      // yoksay
    }
    known.delete(oldest);
  }
  try {
    raw.setItem(key, dataUrl);
  } catch {
    // Kota/kapalı depo: bu görseli ayrı depoya taşıyamıyoruz → data URL kalır.
    logInfo('imageDepot.put.failed', { id });
    return dataUrl;
  }
  idx.push(id);
  writeIndex(raw, idx);
  known.add(id);
  return id;
}

/** Referansı data URL'ye çözer (yoksa/pislikuruysa `null`). */
export function resolveImage(refOrUrl: string): string | null {
  if (!isImageRef(refOrUrl)) return refOrUrl;
  const raw = storage();
  if (!raw) return null;
  const key = KEY_PREFIX + refOrUrl.slice(IMAGE_REF_PREFIX.length);
  try {
    const value = raw.getItem(key);
    if (!value) return null;
    known.add(refOrUrl);
    return value;
  } catch {
    return null;
  }
}

/** Referans listesini çözer: çözülemeyenler (LRU'da düşen) atlanır. */
export function resolveImages(images: readonly string[]): string[] {
  const out: string[] = [];
  for (const value of images) {
    const resolved = resolveImage(value);
    if (resolved) out.push(resolved);
  }
  return out;
}

/**
 * Depoyu referanslara çevirir (kalıcılık için). Data URL olmayan/
 * boş değerler olduğu gibi kalır.
 */
export function refImages(images: readonly string[]): string[] {
  return images.map((value) => (isImageRef(value) ? value : putImage(value)));
}

/** Test/teşhis: depoyu ve bellek işaretlerini boşalt. */
export function clearImageDepot(): void {
  const raw = storage();
  if (raw) {
    for (const id of readIndex(raw)) {
      try {
        raw.removeItem(KEY_PREFIX + id.slice(IMAGE_REF_PREFIX.length));
      } catch {
        // yoksay
      }
    }
    try {
      raw.removeItem(INDEX_KEY);
    } catch {
      // yoksay
    }
  }
  known.clear();
}

/** Test: bu süreçte bilinen kimlikleri sıfırla (depoyu silmeden). */
export function __resetImageRefCache(): void {
  known.clear();
  idCache.clear();
}
