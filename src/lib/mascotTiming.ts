import type { MascotState } from './agentActivity';

/** Aktif durumlarda kare aralığı (ms). Piksel sanatı 60 fps gerektirmez. */
const ACTIVE_FRAME_MS: Record<Exclude<MascotState, 'idle'>, number> = {
  ok: 100,
  think: 160,
  type: 130,
  tool: 120,
  err: 110,
};

/** `subtle` hareket profilinde sanal zaman çarpanı (mevcut davranışla aynı). */
export const SUBTLE_SPEED = 0.55;

/**
 * Boştaki görselin **bir sonraki gerçek değişim anını** bulur (sanal zaman).
 *
 * `draw()` boşta yalnız şu anlarda değişir: gövde bobu 700 ms, çekirdek
 * parlaması 500 ms, göz kırpma `[0, 140)` aralığı (mod 3200). Aralardaki
 * kareler birebir aynı olduğu için 60 fps çizmeye gerek yok.
 */
function nextIdleBoundary(t: number): number {
  const nextMultiple = (period: number) => (Math.floor(t / period) + 1) * period;
  const mod = ((t % 3200) + 3200) % 3200;
  const nextBlink = mod < 140 ? t - mod + 140 : t - mod + 3200;
  return Math.min(nextMultiple(700), nextMultiple(500), nextBlink);
}

/**
 * Bir sonraki çizim için beklenecek gerçek süre (ms).
 *
 * Boşta görsel değişim anlarına, aktif durumlarda kare penceresine göre
 * zamanlanır; `subtle` profilde sanal zaman yavaşladığı için gerçek süre
 * aynı oranda uzar.
 */
export function nextMascotDelay(
  state: MascotState,
  t: number,
  mode: 'full' | 'subtle' = 'full',
): number {
  const virtualDelta =
    state === 'idle' ? Math.max(1, nextIdleBoundary(t) - t) : (ACTIVE_FRAME_MS[state] ?? 100);
  const real = mode === 'subtle' ? virtualDelta / SUBTLE_SPEED : virtualDelta;
  return Math.max(1, Math.round(real));
}
