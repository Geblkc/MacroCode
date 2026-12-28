/**
 * Görsel deposu — ekli görseller data URL yerine **içerik-adresli referansla**
 * (`img:<hash>`) tutulur.
 *
 * Faz 8 (P2-14) yalnız localStorage kaydından görselleri çıkarmıştı; bellekteki
 * `Message.images` ve SQLite satırı hâlâ tam base64 data URL taşıyordu (JPEG
 * başına ~200–400 KB) → boot'ta tüm arşivin görselleri heap'e giriyordu.
 *
 * Faz 10 (P2-14) — bellek sözleşmesi de referansa geçti:
 *  - Tauri'de asıl baytlar `app_data_dir/images/<hash>.dat` altında tutulur
 *    (`src-tauri/src/commands/image.rs`, `image_put/image_get/image_delete`).
 *    Yazma içerik-adresli ve idempotenttir.
 *  - Tarayıcı/dev (Tauri yok) ve disk hatasında localStorage deposu devrede
 *    kalır (`macrocode-image:<hash>`, LRU bütçesi `IMAGE_DEPOT_BUDGET`).
 *  - Bellekteki/kalıcı `Message.images` = referans listesi. Data URL yalnız
 *    görüntülenirken (`useResolvedImages`), sağlayıcıya istek kurulurken
 *    (`hydrateImageItems` — `streamOneTurn`, `useStream`, `streamWithTools`)
 *    ve JSON dışa aktarımında (`hydrateSessionImages`) geçici çözülür.
 *  - Eski kayıtlardaki data URL'ler boot'ta bir kez referansa çevrilir
 *    (`refSessionImages`); kalıcı önbellek yoktur → heap görsellerle büyümez.
 */
import { invoke } from '@tauri-apps/api/core';
import { logInfo } from './logger';
import { isTauri } from './tauri';
import type { Session } from '../types';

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
const ID_CACHE_MAX = 64;
/**
 * Faz 10 — önbellek anahtarları tam data URL'lerdir; yalnız adet sınırı
 * (256 × ~300 KB) on MB'larca görseli GC'den alıkoyabiliyordu. Toplam
 * karakter bütçesi ~1–2 görsel tutar (tekrarlanan `partialize` çağrıları
 * için yeterli), eski kayıtlar düşer.
 */
export const IMAGE_ID_CACHE_MAX_CHARS = 600_000;
let idCacheChars = 0;

function cachedImageId(dataUrl: string): string {
  const hit = idCache.get(dataUrl);
  if (hit) return hit;
  const id = imageId(dataUrl);
  while (
    idCache.size > 0 &&
    (idCache.size >= ID_CACHE_MAX || idCacheChars + dataUrl.length > IMAGE_ID_CACHE_MAX_CHARS)
  ) {
    const oldest = idCache.keys().next();
    if (oldest.done) break;
    idCache.delete(oldest.value);
    idCacheChars -= oldest.value.length;
  }
  idCache.set(dataUrl, id);
  idCacheChars += dataUrl.length;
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
  idCache.clear();
  idCacheChars = 0;
}

/** Test: bu süreçte bilinen kimlikleri sıfırla (depoyu silmeden). */
export function __resetImageRefCache(): void {
  known.clear();
  idCache.clear();
  idCacheChars = 0;
}

/** Test/teşhis: `idCache` durumu (adet + toplam karakter). */
export function __imageIdCacheStats(): { size: number; chars: number } {
  return { size: idCache.size, chars: idCacheChars };
}

/* ───────────── Faz 10 (P2-14) — disk deposu + async çözme ─────────────
 *
 * Faz 8'de görseller yalnız localStorage kaydından çıkarılmıştı; bellekteki
 * `Message.images` hâlâ tam data URL (base64) tutuyordu ve DB satırına da
 * öyle yazılıyordu → boot'ta tüm arşivin görselleri heap'e giriyordu.
 *
 * Yeni sözleşme (Faz 10):
 *  - Bellekteki `Message.images` **referanstır** (`img:<hash>`). Data URL
 *    yalnız görüntülenirken / sağlayıcıya istek kurulurken / dışa aktarımda
 *    geçici çözülür, iş bitince bırakılır.
 *  - Tauri'de asıl baytlar `app_data_dir/images/<hash>.dat` altında tutulur
 *    (`commands/image.rs`). Tarayıcı/dev'de localStorage deposuna düşer.
 *  - Eski kayıtlar (data URL'li DB/localStorage) boot'ta bir kez referansa
 *    çevrilir (`refSessionImages`), böylece heap'teki base64 serbest kalır.
 */

/** Tauri disk komutunu çağırır (tarayıcı ortamında çağrılmaz). */
async function invokeImage<T>(cmd: string, args: Record<string, unknown>): Promise<T> {
  return invoke<T>(cmd, args);
}

/**
 * Görseli kalıcı depoya yazar ve referansını döner (Faz 10 async).
 * Tauri'de diske, değilse localStorage'a yazar; ikisi de başarısızsa data
 * URL'yi olduğu gibi döner (veri kaybı yok).
 */
export async function putImageAsync(dataUrl: string): Promise<string> {
  if (isImageRef(dataUrl)) return dataUrl;
  const id = cachedImageId(dataUrl);
  if (isTauri()) {
    try {
      await invokeImage('image_put', { id, data: dataUrl });
      known.add(id);
      return id;
    } catch (e) {
      // Disk yazılamadı (izin/disk dolu): localStorage yedeğine düş.
      logInfo('imageDepot.disk.put.failed', {
        id,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }
  return putImage(dataUrl);
}

/**
 * Referansı data URL'ye çözer (Faz 10 async). Tauri'de diskten okur; diskte
 * yoksa (eski Faz 8 localStorage kaydı) oraya düşer.
 */
export async function resolveImageAsync(refOrUrl: string): Promise<string | null> {
  if (!isImageRef(refOrUrl)) return refOrUrl;
  if (isTauri()) {
    try {
      const value = await invokeImage<string | null>('image_get', { id: refOrUrl });
      if (value) {
        known.add(refOrUrl);
        return value;
      }
    } catch {
      // Disk okunamadı → localStorage yedeğine düş.
    }
  }
  return resolveImage(refOrUrl);
}

/** Referans listesini data URL'ye çözer; çözülemeyenler atlanır. */
export async function resolveImagesAsync(images: readonly string[]): Promise<string[]> {
  const resolved = await Promise.all(images.map((value) => resolveImageAsync(value)));
  return resolved.filter((value): value is string => value !== null && value !== '');
}

/** Görsel listesini referanslara çevirir (async; disk deposu). */
export async function refImagesAsync(images: readonly string[]): Promise<string[]> {
  if (images.every(isImageRef)) return [...images];
  return Promise.all(images.map((value) => (isImageRef(value) ? value : putImageAsync(value))));
}

/** `images` alanı taşıyan öğelerin referanslarını data URL'ye çözer (kopya). */
export async function hydrateImageItems<T extends { images?: string[] }>(
  items: readonly T[],
): Promise<T[]> {
  if (!items.some((item) => item.images?.some(isImageRef))) return items as T[];
  return Promise.all(
    items.map(async (item) => {
      if (!item.images || !item.images.some(isImageRef)) return item;
      const images = await resolveImagesAsync(item.images);
      return { ...item, images };
    }),
  );
}

/** Bir mesaj listesinde çözülmemiş data URL görsel var mı? (migration kapısı) */
export function hasInlineImages<T extends { images?: string[] }>(items: readonly T[]): boolean {
  return items.some((item) => item.images?.some((v) => !isImageRef(v)));
}

/** Oturumu sağlayıcı/dışa aktarım için data URL'li kopyasına çevirir. */
export async function hydrateSessionImages(session: Session): Promise<Session> {
  if (!session.messages.some((m) => m.images?.some(isImageRef))) return session;
  const messages = await hydrateImageItems(session.messages);
  return { ...session, messages };
}

/**
 * Oturumdaki data URL görselleri depoya yazıp referansa çevirir (migration).
 * Değişiklik yoksa **aynı** oturum referansını döner (gereksiz kopya yok).
 */
export async function refSessionImages(session: Session): Promise<Session> {
  if (!session.messages.some((m) => m.images?.some((v) => !isImageRef(v)))) return session;
  let changed = false;
  const messages = await Promise.all(
    session.messages.map(async (m) => {
      if (!m.images?.length || m.images.every(isImageRef)) return m;
      const images = await refImagesAsync(m.images);
      changed = true;
      return { ...m, images };
    }),
  );
  return changed ? { ...session, messages } : session;
}
