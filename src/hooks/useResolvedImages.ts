/**
 * Faz 10 — görsel referanslarını görüntüleme için data URL'ye çözer.
 *
 * Bellekteki `Message.images` artık `img:<hash>` referansıdır (data URL
 * değil); bileşen ekranda göstermeden önce bu kancayla çözer. Dizi referansı
 * değişmedikçe (memo'lu satırlar) yeniden okuma yapılmaz; bileşen sökülünce
 * çözülen data URL serbest kalır (kalıcı önbellek yok → heap büyümez).
 */
import { useEffect, useState } from 'react';
import { isImageRef, resolveImageAsync } from '../lib/imageDepot';

function initialValue(images: readonly string[]): string[] {
  return images.map((value) => (isImageRef(value) ? '' : value));
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** Referansları çözer; çözülemeyen (veya henüz çözülmemiş) girdiler `''` olur. */
export function useResolvedImages(images: readonly string[] | undefined): string[] {
  const list = images ?? EMPTY;
  const [resolved, setResolved] = useState<string[]>(() => initialValue(list));

  useEffect(() => {
    const current = images ?? EMPTY;
    if (current.length === 0) {
      setResolved((prev) => (prev.length === 0 ? prev : []));
      return;
    }
    if (!current.some(isImageRef)) {
      setResolved((prev) => (sameList(prev, current) ? prev : [...current]));
      return;
    }
    let cancelled = false;
    void Promise.all(
      current.map(async (value) => {
        if (!isImageRef(value)) return value;
        try {
          return (await resolveImageAsync(value)) ?? '';
        } catch {
          return '';
        }
      }),
    ).then((out) => {
      if (cancelled) return;
      setResolved((prev) => (sameList(prev, out) ? prev : out));
    });
    return () => {
      cancelled = true;
    };
  }, [images]);

  return resolved;
}

const EMPTY: readonly string[] = [];
