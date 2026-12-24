import { describe, expect, it } from 'vitest';
import { nextMascotDelay } from './mascotTiming';

describe('PixelMascot — olay tabanlı zamanlama', () => {
  it('boşta 60 fps yerine yalnız görsel değişim anlarına zamanlanır', () => {
    // 0 ms: kırpma [0,140) aralığında, gövde bobu 700, çekirdek 500 → sonraki sınır 140.
    expect(nextMascotDelay('idle', 0)).toBe(140);
    // 140 ms: kırpma bitti, bob 700, çekirdek 500 → 500.
    expect(nextMascotDelay('idle', 140)).toBe(360);
    // 3000 ms: blink 3200'de başlar, bob 3500, çekirdek 3000 → aynı an geçmiş, 3200.
    expect(nextMascotDelay('idle', 3000)).toBe(200);
    // 10 saniyede planlanan çizim sayısı saniyede 60 kareden (600) çok az olmalı.
    let t = 0;
    let wakeups = 0;
    while (t < 10_000) {
      const delay = nextMascotDelay('idle', t);
      expect(delay).toBeGreaterThan(0);
      t += delay;
      wakeups++;
    }
    expect(wakeups).toBeLessThan(90);
  });

  it('aktif durumlar sınırlı kare hızında çalışır', () => {
    expect(nextMascotDelay('type', 0)).toBe(130);
    expect(nextMascotDelay('tool', 0)).toBe(120);
    expect(nextMascotDelay('think', 0)).toBe(160);
    expect(nextMascotDelay('ok', 0)).toBe(100);
    expect(nextMascotDelay('err', 0)).toBe(110);
  });

  it('subtle profilde zaman aralığı uzar', () => {
    expect(nextMascotDelay('type', 0, 'subtle')).toBeGreaterThan(nextMascotDelay('type', 0));
    expect(nextMascotDelay('idle', 140, 'subtle')).toBe(Math.round(360 / 0.55));
  });
});
