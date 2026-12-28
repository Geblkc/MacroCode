import { useEffect, useRef } from 'react';
import type { MascotState } from '../lib/agentActivity';
import { SUBTLE_SPEED, nextMascotDelay } from '../lib/mascotTiming';

interface Props {
  state: MascotState;
  /** Animasyon zamanına eklenecek kaydırma (ms); yan yana maskotlar senkron kırpmasın diye. */
  offset?: number;
}

/**
 * Prototipteki 18×24 pikselli BOT-7 maskotu.
 * Canvas ile çizilir; CSS'te ana maskot 36×48, küçük maskotlar 18×24
 * gösterilip `image-rendering: pixelated` ile keskin tutulur.
 * Dekoratiftir — erişilebilir metin `AgentPresence` içindeki sr-only canlı
 * bölgededir.
 */
const PALETTE = {
  out: '#06301c',
  body: '#00e676',
  shade: '#00a955',
  light: '#9dffc4',
  screen: '#04160d',
  eye: '#d6ffe6',
  err: '#ff6b6b',
  tool: '#6fd6ff',
  confetti: ['#9dffc4', '#ffd166', '#7fd8ff', '#ff9ec2'],
} as const;

function draw(ctx: CanvasRenderingContext2D, t: number, st: MascotState) {
  const frame = Math.floor(t / 180) % 2;
  let ox = 1;
  let oy = 4;

  ctx.clearRect(0, 0, 18, 24);

  if (st === 'idle') oy += Math.floor(t / 700) % 2;
  if (st === 'ok') oy -= Math.round(Math.abs(Math.sin(t / 170)) * 3);
  if (st === 'err' && Math.floor(t / 70) % 2) ox += 1;

  const r = (x: number, y: number, w: number, h: number, c: string) => {
    ctx.fillStyle = c;
    ctx.fillRect(ox + x, oy + y, w, h);
  };
  const a = (x: number, y: number, w: number, h: number, c: string) => {
    ctx.fillStyle = c;
    ctx.fillRect(x, y, w, h);
  };

  // zemin gölgesi
  a(4, 22, 10, 1, 'rgba(0,0,0,.22)');

  // anten — düşünürken nabız gibi yanar
  const antenna = st === 'think' && Math.floor(t / 300) % 2 ? 1 : 0;
  r(7, 2, 2, 1, PALETTE.out);
  r(7 + antenna, 0, 2, 2, PALETTE.light);

  // kulaklar
  r(0, 6, 2, 3, PALETTE.shade);
  r(14, 6, 2, 3, PALETTE.shade);

  // kafa
  r(2, 3, 12, 9, PALETTE.out);
  r(3, 4, 10, 7, PALETTE.body);
  r(3, 4, 10, 1, PALETTE.light);
  r(3, 10, 10, 1, PALETTE.shade);
  r(4, 5, 8, 5, PALETTE.screen);

  // yüz
  const eye = st === 'err' ? PALETTE.err : st === 'tool' ? PALETTE.tool : PALETTE.eye;
  const blink = t % 3200 < 140;

  if (st === 'ok') {
    [
      [5, 7],
      [6, 6],
      [7, 7],
      [9, 7],
      [10, 6],
      [11, 7],
    ].forEach(([x, y]) => r(x, y, 1, 1, eye));
    r(6, 9, 4, 1, eye);
  } else if (st === 'err') {
    [
      [5, 6],
      [7, 6],
      [6, 7],
      [5, 8],
      [7, 8],
      [9, 6],
      [11, 6],
      [10, 7],
      [9, 8],
      [11, 8],
    ].forEach(([x, y]) => r(x, y, 1, 1, eye));
  } else if (st === 'think') {
    const shift = Math.floor(t / 700) % 2;
    r(5 + shift, 6, 2, 2, eye);
    r(9 + shift, 6, 2, 2, eye);
  } else if (st === 'type') {
    r(5, 7, 2, 2, eye);
    r(9, 7, 2, 2, eye);
    r(5 + (Math.floor(t / 120) % 6), 9, 2, 1, PALETTE.light);
  } else if (st === 'tool') {
    r(5, 7, 2, 2, eye);
    r(9, 7, 2, 2, eye);
    r(7, 9, 2, 1, PALETTE.light);
  } else {
    if (blink) {
      r(5, 7, 2, 1, eye);
      r(9, 7, 2, 1, eye);
    } else {
      r(5, 6, 2, 2, eye);
      r(9, 6, 2, 2, eye);
    }
    r(7, 9, 2, 1, PALETTE.light);
  }

  // gövde
  r(4, 12, 8, 4, PALETTE.out);
  r(5, 12, 6, 3, PALETTE.body);
  r(5, 14, 6, 1, PALETTE.shade);
  const core = st === 'tool' ? PALETTE.tool : Math.floor(t / 500) % 2 ? PALETTE.light : PALETTE.eye;
  r(7, 13, 2, 1, core);

  // kollar
  let la = 0;
  let ra = 0;
  if (st === 'type') {
    la = Math.floor(t / 110) % 2;
    ra = 1 - la;
  }
  if (st === 'tool') {
    la = Math.floor(t / 130) % 2 ? -2 : 0;
    ra = la === 0 ? -2 : 0;
  }

  if (st === 'ok') {
    r(0, 10, 2, 3, PALETTE.out);
    r(0, 10, 1, 2, PALETTE.body);
    r(14, 10, 2, 3, PALETTE.out);
    r(15, 10, 1, 2, PALETTE.body);
  } else {
    r(2, 12 + la, 2, 3, PALETTE.out);
    r(2, 12 + la, 1, 2, PALETTE.body);
    r(12, 12 + ra, 2, 3, PALETTE.out);
    r(13, 12 + ra, 1, 2, PALETTE.body);
  }

  // bacaklar
  let lh = 2;
  let rh = 2;
  if (st === 'type' || st === 'tool') {
    if (frame) lh = 1;
    else rh = 1;
  }
  r(5, 16, 2, lh, PALETTE.out);
  r(4, 15 + lh, 3, 1, PALETTE.out);
  r(9, 16, 2, rh, PALETTE.out);
  r(9, 15 + rh, 3, 1, PALETTE.out);

  // durum süslemeleri
  if (st === 'think') {
    const n = 1 + (Math.floor(t / 400) % 3);
    for (let i = 0; i < n; i++) a(11 + i * 2, 0, 1, 1, PALETTE.shade);
  }

  if (st === 'err') {
    const marks: Array<[number, number]> = [
      [13, 0],
      [14, 0],
      [15, 0],
      [15, 1],
      [14, 2],
      [14, 4],
    ];
    marks.forEach(([x, y]) => a(x + 1, y, 1, 1, PALETTE.err));
  }

  if (st === 'type') {
    const k = Math.floor(t / 90) % 4;
    a(1 + k * 4, 12 + (k % 2) * 2, 1, 1, PALETTE.light);
    a(16 - k * 3, 13, 1, 1, PALETTE.light);
  }

  if (st === 'tool') {
    const spark = Math.floor(t / 120) % 3;
    a(1 + spark * 4, 11, 1, 1, PALETTE.tool);
    a(16 - spark * 3, 12, 1, 1, PALETTE.light);
    a(13, 2 + (spark % 2) * 2, 1, 1, PALETTE.tool);
  }

  if (st === 'ok') {
    for (let j = 0; j < 7; j++) {
      const phase = (t / 300 + j * 0.37) % 1;
      const x = Math.floor((j * 7 + 3) % 18);
      const y = Math.floor(phase * 14);
      a(x, y, 1, 1, PALETTE.confetti[j % PALETTE.confetti.length]);
    }
  }
}

export default function PixelMascot({ state, offset = 0 }: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef<MascotState>(state);
  const offsetRef = useRef(offset);
  const restartRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    stateRef.current = state;
    restartRef.current?.();
  }, [state]);

  useEffect(() => {
    offsetRef.current = offset;
    restartRef.current?.();
  }, [offset]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    ctx.imageSmoothingEnabled = false;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
    const root = document.documentElement;
    let timer = 0;
    let lastTs = 0;
    let clock = 0;
    let inView = true;
    let focused = true;

    const getMode = (): 'off' | 'subtle' | 'full' => {
      if (reduce.matches) return 'off';
      const attr = root.getAttribute('data-motion');
      if (attr === 'off') return 'off';
      if (attr === 'subtle') return 'subtle';
      return 'full';
    };

    const clearTimer = () => {
      if (timer) {
        window.clearTimeout(timer);
        timer = 0;
      }
    };

    const isActive = () => !document.hidden && focused && inView && getMode() !== 'off';

    const tick = () => {
      timer = 0;
      if (!isActive()) return;
      const now = performance.now();
      const dt = lastTs ? Math.min(1000, Math.max(0, now - lastTs)) : 0;
      lastTs = now;
      const mode = getMode();
      if (mode === 'off') return;
      const speed = mode === 'subtle' ? SUBTLE_SPEED : 1;
      clock += dt * speed;
      const t = clock + offsetRef.current;
      draw(ctx, t, stateRef.current);
      schedule(t, mode);
    };

    const schedule = (t: number, mode: 'full' | 'subtle') => {
      clearTimer();
      if (!isActive()) return;
      timer = window.setTimeout(tick, nextMascotDelay(stateRef.current, t, mode));
    };

    /** Durum/görünürlük/profil değişince anında çiz ve zamanlamayı yenile. */
    const restart = () => {
      clearTimer();
      const mode = getMode();
      if (mode === 'off') {
        draw(ctx, offsetRef.current, stateRef.current);
        return;
      }
      if (!isActive()) return;
      lastTs = 0;
      const t = clock + offsetRef.current;
      draw(ctx, t, stateRef.current);
      schedule(t, mode);
    };

    restartRef.current = restart;
    restart();

    const onVisibility = () => {
      if (document.hidden) clearTimer();
      else restart();
    };
    const onReduceChange = () => restart();
    const observer = new MutationObserver(restart);
    observer.observe(root, { attributes: true, attributeFilter: ['data-motion'] });

    const io =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver((entries) => {
            const entry = entries[entries.length - 1];
            if (!entry) return;
            inView = entry.isIntersecting;
            if (inView) restart();
            else clearTimer();
          })
        : null;
    io?.observe(canvas);

    const onBlur = () => {
      focused = false;
      clearTimer();
    };
    const onFocus = () => {
      focused = true;
      restart();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', onBlur);
    window.addEventListener('focus', onFocus);
    reduce.addEventListener?.('change', onReduceChange);

    return () => {
      restartRef.current = null;
      clearTimer();
      observer.disconnect();
      io?.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('focus', onFocus);
      reduce.removeEventListener?.('change', onReduceChange);
    };
  }, []);

  return (
    <canvas ref={canvasRef} className="pixel-mascot" width={18} height={24} aria-hidden="true" />
  );
}
