import { useEffect, useRef } from 'react';

/**
 * Sohbet arka planı dekoratif katmanı.
 *
 * Hangi desenin/rengin/opaklığın görüneceğini CSS `<html data-chat-bg=...>`
 * nitelikleri ve `--chat-bg-*` değişkenleri belirler (bkz. `styles/appearance.css`
 * ve `lib/appearance.ts`). Ayar modalı canlı önizlemede yalnız kök niteliklerini
 * değiştirir, Terminal yeniden render olmaz. Katman ekran okuyuculardan gizlidir
 * ve tıklamayı engellemez.
 *
 * `spotlight` modunda imleç koordinatları (`--mx`, `--my`) yalnız rAF ile
 * kısıtlanarak doğrudan DOM stiline yazılır (React render tetiklemez).
 *
 * `Terminal` bu bileşeni `key` ile remount eder; böylece sohbet başladığında
 * (ilk mesaj / oturum değişimi) CSS giriş animasyonu — ör. neon ışımanın
 * ortadan açılması — baştan oynar.
 */
export default function ChatBackground() {
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const root = document.documentElement;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
    let raf = 0;
    let listening = false;
    let pendingX = 50;
    let pendingY = 42;

    const flush = () => {
      raf = 0;
      el.style.setProperty('--mx', `${pendingX.toFixed(1)}%`);
      el.style.setProperty('--my', `${pendingY.toFixed(1)}%`);
    };

    const onPointerMove = (e: PointerEvent) => {
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      pendingX = Math.min(100, Math.max(0, ((e.clientX - rect.left) / rect.width) * 100));
      pendingY = Math.min(100, Math.max(0, ((e.clientY - rect.top) / rect.height) * 100));
      if (!raf) raf = window.requestAnimationFrame(flush);
    };

    const detach = () => {
      if (listening) {
        window.removeEventListener('pointermove', onPointerMove);
        listening = false;
      }
      if (raf) {
        window.cancelAnimationFrame(raf);
        raf = 0;
      }
    };

    const sync = () => {
      const isSpotlight = root.getAttribute('data-chat-bg') === 'spotlight';
      const motionOff = reduce.matches || root.getAttribute('data-motion') === 'off';
      if (isSpotlight && !motionOff) {
        if (!listening) {
          window.addEventListener('pointermove', onPointerMove, { passive: true });
          listening = true;
        }
      } else {
        detach();
      }
    };

    sync();

    const observer = new MutationObserver(sync);
    observer.observe(root, {
      attributes: true,
      attributeFilter: ['data-chat-bg', 'data-motion'],
    });
    reduce.addEventListener?.('change', sync);

    return () => {
      detach();
      observer.disconnect();
      reduce.removeEventListener?.('change', sync);
    };
  }, []);

  return <div ref={ref} className="chat-bg" aria-hidden="true" />;
}
