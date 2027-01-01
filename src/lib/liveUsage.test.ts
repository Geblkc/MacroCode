import { describe, expect, it } from 'vitest';
import {
  LIVE_MIN_ELAPSED_MS,
  LIVE_WINDOW_MS,
  averageTokensPerSec,
  createLiveMeter,
  formatTokensPerSec,
  inputSeedOf,
} from './liveUsage';

function clock(start = 0) {
  let t = start;
  return {
    now: () => t,
    advance: (ms: number) => {
      t += ms;
    },
  };
}

describe('canlı kullanım ölçümü', () => {
  it('delta metnini chars/4 ile token sayar', () => {
    const c = clock();
    const m = createLiveMeter({ now: c.now });
    m.pushText('abcd'.repeat(25)); // 100 karakter → 25 token
    c.advance(1000);
    expect(m.outputEstimate).toBe(25);
    expect(m.snapshot().output).toBe(25);
  });

  it('reasoning de üretilen token sayılır', () => {
    const c = clock();
    const m = createLiveMeter({ now: c.now });
    m.pushText('abcd'.repeat(10));
    m.pushReasoning('abcd'.repeat(10));
    expect(m.snapshot().output).toBe(20);
  });

  it('ilk ölçüm penceresi dolmadan hız null döner', () => {
    const c = clock();
    const m = createLiveMeter({ now: c.now });
    m.pushText('abcd'.repeat(50));
    c.advance(LIVE_MIN_ELAPSED_MS - 1);
    expect(m.snapshot().tokensPerSec).toBeNull();

    c.advance(1);
    const rate = m.snapshot().tokensPerSec;
    expect(rate).not.toBeNull();
    expect(rate!).toBeGreaterThan(0);
  });

  it('kayan pencere ortalaması üretim durunca sıfıra iner', () => {
    const c = clock();
    const m = createLiveMeter({ now: c.now });
    m.pushText('abcd'.repeat(50)); // 50 token @ t=0
    c.advance(1000);
    const early = m.snapshot().tokensPerSec!;
    expect(early).toBeCloseTo(50, 0);

    // Pencere tamamen boşalana kadar bekle.
    c.advance(LIVE_WINDOW_MS + 1000);
    expect(m.snapshot().tokensPerSec).toBe(0);
  });

  it('gerçek usage gelince tahmin mutabakata döner', () => {
    const c = clock();
    const m = createLiveMeter({ now: c.now, inputSeed: 1000 });
    m.pushText('abcd'.repeat(100)); // 100 token tahmini
    expect(m.snapshot().estimated).toBe(true);
    expect(m.snapshot().input).toBe(1000);

    m.reconcile({ input: 1200, output: 80, reasoning: 20 });
    const snap = m.snapshot();
    expect(snap.estimated).toBe(false);
    expect(snap.reconciled).toBe(true);
    expect(snap.input).toBe(1200);
    expect(snap.output).toBe(100); // 80 + 20
  });

  it("usage event'leri kümülatiftir: daha küçük değer geriye düşürmez", () => {
    const m = createLiveMeter({ now: clock().now });
    m.reconcile({ input: 500, output: 300 });
    m.reconcile({ input: 100, output: 50 });
    const snap = m.snapshot();
    expect(snap.input).toBe(500);
    expect(snap.output).toBe(300);
  });

  it('finish son hızı dondurur ve sonraki deltaları yok sayar', () => {
    const c = clock();
    const m = createLiveMeter({ now: c.now });
    m.pushText('abcd'.repeat(50));
    c.advance(1000);
    m.finish();
    const frozen = m.snapshot().tokensPerSec;
    expect(frozen).not.toBeNull();

    m.pushText('abcd'.repeat(500));
    c.advance(1000);
    expect(m.snapshot().output).toBe(50);
    expect(m.snapshot().tokensPerSec).toBe(frozen);
  });

  it('reset yeni tur için tahminleri sıfırlar, tohum girdisini günceller', () => {
    const c = clock();
    const m = createLiveMeter({ now: c.now, inputSeed: 100 });
    m.pushText('abcd'.repeat(40));
    m.reconcile({ input: 900, output: 40 });
    m.reset(1200);
    const snap = m.snapshot();
    expect(snap.output).toBe(0);
    expect(snap.input).toBe(1200);
    expect(snap.estimated).toBe(true);
    expect(m.outputEstimate).toBe(0);
  });

  it('bozuk (negatif/NaN) değerler sayacı bozmaz', () => {
    const m = createLiveMeter({ now: clock().now });
    m.reconcile({ input: Number.NaN, output: -40 });
    m.pushText('');
    const snap = m.snapshot();
    expect(snap.input).toBe(0);
    expect(snap.output).toBe(0);
    expect(snap.estimated).toBe(true);
  });
});

describe('girdi tohumu', () => {
  it("son gerçek isteğin input token'ını seçer", () => {
    const msgs = [
      { lastRequest: { input: 100, output: 5 } },
      {},
      { lastRequest: { input: 900, output: 50 } },
      {},
    ];
    expect(inputSeedOf(msgs)).toBe(900);
  });

  it('lastRequest yoksa 0 döner', () => {
    expect(inputSeedOf([{}, {}])).toBe(0);
    expect(inputSeedOf([])).toBe(0);
  });

  it('bozuk/negatif input değerleri atlanır, öncekine düşülür', () => {
    const msgs = [
      { lastRequest: { input: 400, output: 10 } },
      { lastRequest: { input: Number.NaN, output: 1 } },
      { lastRequest: { input: -20, output: 1 } },
    ];
    expect(inputSeedOf(msgs)).toBe(400);
  });
});

describe('tamamlanmış tur hızı', () => {
  it('çıktı / süreden tok/s üretir', () => {
    expect(averageTokensPerSec(1000, 2000)).toBe(500);
    expect(averageTokensPerSec(120, 1000)).toBe(120);
  });

  it('geçersiz girdide null döner', () => {
    expect(averageTokensPerSec(0, 1000)).toBeNull();
    expect(averageTokensPerSec(100, 0)).toBeNull();
    expect(averageTokensPerSec(Number.NaN, 1000)).toBeNull();
    expect(averageTokensPerSec(100, -5)).toBeNull();
  });

  it('biçimlendirme: 10 altı tek ondalık, üstü tam sayı', () => {
    expect(formatTokensPerSec(4.26)).toBe('4.3');
    expect(formatTokensPerSec(4)).toBe('4');
    expect(formatTokensPerSec(38.7)).toBe('39');
    expect(formatTokensPerSec(0)).toBe('0');
    expect(formatTokensPerSec(Number.NaN)).toBe('0');
  });
});
