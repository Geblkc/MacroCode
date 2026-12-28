import { beforeEach, describe, expect, it } from 'vitest';
import {
  IMAGE_REF_PREFIX,
  IMAGE_ID_CACHE_MAX_CHARS,
  __imageIdCacheStats,
  __resetImageRefCache,
  imageId,
  isImageRef,
  putImage,
} from './imageDepot';

beforeEach(() => {
  __resetImageRefCache();
});

describe('imageDepot — Faz 10 kimlik önbelleği bütçesi', () => {
  it('imageId içerik-adreslidir ve ref öneki taşır', () => {
    const a = imageId('data:image/jpeg;base64,AAA');
    const b = imageId('data:image/jpeg;base64,AAA');
    const c = imageId('data:image/jpeg;base64,AAB');
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(isImageRef(a)).toBe(true);
    expect(a.startsWith(IMAGE_REF_PREFIX)).toBe(true);
  });

  it('toplam karakter bütçesi aşılınca eski anahtarlar düşer', () => {
    // localStorage yok (node) → putImage data URL'yi olduğu gibi döner, ama
    // kimlik önbelleği yine güncellenir.
    const big = 'data:image/jpeg;base64,' + 'A'.repeat(Math.floor(IMAGE_ID_CACHE_MAX_CHARS * 0.6));
    const id = putImage(big);
    expect(id).toBe(big);
    expect(__imageIdCacheStats().chars).toBe(big.length);
    // İkinci büyük görsel bütçeyi aşar → ilki düşer, toplam sınırda kalır.
    const big2 = 'data:image/jpeg;base64,' + 'B'.repeat(Math.floor(IMAGE_ID_CACHE_MAX_CHARS * 0.6));
    putImage(big2);
    const stats = __imageIdCacheStats();
    expect(stats.size).toBe(1);
    expect(stats.chars).toBe(big2.length);
    expect(stats.chars).toBeLessThanOrEqual(IMAGE_ID_CACHE_MAX_CHARS);
  });
});
