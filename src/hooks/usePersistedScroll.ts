import { useCallback, useEffect, useRef } from 'react';
import type { RefObject } from 'react';

/**
 * Faz 7 (P1-C) — panel remount'unda scroll pozisyonunu korur.
 *
 * `RightDock` gizli sekmeleri artık koşullu render ediyor (ağır paneller
 * yalnız aktifken mount → gizliyken her deltada render olmuyorlar). Bu boşa
 * işi kesiyor ama remount'ta panelin scroll konumu sıfırlanırdı. Kullanıcı
 * beklemediği bir sıçrama görmesin diye **kaydıran elemanın** `scrollTop`'u
 * anahtar başına hatırlanır ve remount'ta geri uygulanır.
 *
 * Kaydırma çoğunlukla panelin bir **çocuğunda** olur (`.ctx-scroll`,
 * `.artifacts`, `.sh-panel` listesi); bu yüzden dinleme `capture` fazında
 * yapılır ve ilk gerçekten kaydırılabilir eleman bulunur.
 */
const offsets = new Map<string, number>();

/** Test temizliği. */
export function clearPersistedScroll(): void {
  offsets.clear();
}

function isScrollable(el: HTMLElement): boolean {
  if (typeof getComputedStyle !== 'function') return false;
  return /(auto|scroll)/.test(getComputedStyle(el).overflowY);
}

/** `host` altındaki ilk gerçekten kaydırılabilir eleman. */
function scrollerOf(host: HTMLElement): HTMLElement | null {
  if (isScrollable(host) && host.scrollHeight > host.clientHeight) return host;
  for (const child of Array.from(host.children)) {
    if (child instanceof HTMLElement && isScrollable(child)) return child;
  }
  return null;
}

export interface PersistedScroll<T extends HTMLElement> {
  ref: RefObject<T | null>;
  /** Kapsayıcıya `onScrollCapture` olarak bağlanır. */
  onScrollCapture: () => void;
}

export function usePersistedScroll<T extends HTMLElement>(key: string): PersistedScroll<T> {
  const ref = useRef<T | null>(null);

  // Mount: kaydedilmiş ofseti geri uygula. Unmount: son ofseti hatırla.
  useEffect(() => {
    const host = ref.current;
    if (!host) return;
    const saved = offsets.get(key);
    if (saved !== undefined && saved > 0) {
      const target = scrollerOf(host);
      if (target) target.scrollTop = saved;
    }
    return () => {
      const target = scrollerOf(host);
      if (target) offsets.set(key, target.scrollTop);
    };
  }, [key]);

  const onScrollCapture = useCallback(() => {
    const host = ref.current;
    if (!host) return;
    const target = scrollerOf(host);
    if (target) offsets.set(key, target.scrollTop);
  }, [key]);

  return { ref, onScrollCapture };
}
