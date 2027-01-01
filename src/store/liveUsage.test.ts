import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  LINGER_MS,
  PUBLISH_MS,
  beginLiveUsage,
  dropLiveUsage,
  endLiveUsage,
  flushPendingLiveUsage,
  liveUsageFor,
  pushLiveReasoning,
  pushLiveText,
  reconcileLiveUsage,
  resetLiveUsage,
  useLiveUsageStore,
} from './liveUsage';

const S1 = 'oturum-1';
const S2 = 'oturum-2';

describe("canlı kullanım store'u", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_700_000_000_000);
    resetLiveUsage();
  });

  afterEach(() => {
    resetLiveUsage();
    vi.useRealTimers();
  });

  it('beginLiveUsage sayaç kaydını açıp girdi tohumunu taşır', () => {
    beginLiveUsage(S1, 1200);
    vi.advanceTimersByTime(PUBLISH_MS);
    const entry = liveUsageFor(S1);
    expect(entry).not.toBeNull();
    expect(entry!.active).toBe(true);
    expect(entry!.input).toBe(1200);
    expect(entry!.output).toBe(0);
  });

  it('deltalar geldikçe sayaç güncellenir, yayın throttle edilir', () => {
    beginLiveUsage(S1);
    vi.advanceTimersByTime(PUBLISH_MS);
    const writes: number[] = [];
    const unsub = useLiveUsageStore.subscribe((s) => {
      writes.push(s.entries[S1]?.output ?? -1);
    });

    // 100 ms boyunca 10 ms'de bir delta: ~10 yazma değil, en fazla 1-2 yayın.
    for (let i = 0; i < 10; i++) {
      pushLiveText(S1, 'abcd');
      vi.advanceTimersByTime(10);
    }
    // Son bekleyen değer zamanlayıcıyla yayımlanır.
    vi.advanceTimersByTime(PUBLISH_MS);
    unsub();

    expect(writes.length).toBeLessThanOrEqual(2);
    expect(writes.length).toBeGreaterThan(0);
    expect(liveUsageFor(S1)!.output).toBe(10);
  });

  it('reasoning de üretilen token sayacına eklenir', () => {
    beginLiveUsage(S1);
    pushLiveReasoning(S1, 'abcd'.repeat(25)); // 25 token
    vi.advanceTimersByTime(PUBLISH_MS);
    expect(liveUsageFor(S1)!.output).toBe(25);
  });

  it('gerçek usage gelince mutabakat yapılır (estimated false)', () => {
    beginLiveUsage(S1);
    pushLiveText(S1, 'abcd'.repeat(100)); // 100 tahmini
    vi.advanceTimersByTime(PUBLISH_MS);
    expect(liveUsageFor(S1)!.estimated).toBe(true);

    reconcileLiveUsage(S1, { input: 1200, output: 80, reasoning: 20 });
    vi.advanceTimersByTime(PUBLISH_MS);
    const entry = liveUsageFor(S1)!;
    expect(entry.estimated).toBe(false);
    expect(entry.input).toBe(1200);
    expect(entry.output).toBe(100);
  });

  it('endLiveUsage son değeri hemen yayımlar, bir süre sonra kaydı düşürür', () => {
    beginLiveUsage(S1);
    pushLiveText(S1, 'abcd'.repeat(200)); // 200 token
    vi.advanceTimersByTime(600);
    endLiveUsage(S1);

    const entry = liveUsageFor(S1);
    expect(entry).not.toBeNull();
    expect(entry!.active).toBe(false);
    expect(entry!.output).toBe(200);

    vi.advanceTimersByTime(LINGER_MS + 1);
    expect(liveUsageFor(S1)).toBeNull();
  });

  it('oturumlar birbirinden izole: bir oturumun deltası diğerini etkilemez', () => {
    beginLiveUsage(S1);
    beginLiveUsage(S2);
    pushLiveText(S1, 'abcd'.repeat(40));
    vi.advanceTimersByTime(PUBLISH_MS);
    expect(liveUsageFor(S1)!.output).toBe(40);
    expect(liveUsageFor(S2)!.output).toBe(0);

    endLiveUsage(S1);
    vi.advanceTimersByTime(LINGER_MS + 1);
    expect(liveUsageFor(S1)).toBeNull();
    expect(liveUsageFor(S2)).not.toBeNull();
  });

  it('beginLiveUsage deneyen turda sayaçları sıfırlar', () => {
    beginLiveUsage(S1, 100);
    pushLiveText(S1, 'abcd'.repeat(50));
    vi.advanceTimersByTime(PUBLISH_MS);
    expect(liveUsageFor(S1)!.output).toBe(50);

    beginLiveUsage(S1, 900);
    vi.advanceTimersByTime(PUBLISH_MS);
    const entry = liveUsageFor(S1)!;
    expect(entry.output).toBe(0);
    expect(entry.input).toBe(900);
    expect(entry.active).toBe(true);
  });

  it('dropLiveUsage kaydı ve zamanlayıcıları temizler', () => {
    beginLiveUsage(S1);
    pushLiveText(S1, 'abcd');
    dropLiveUsage(S1);
    vi.advanceTimersByTime(PUBLISH_MS * 4);
    expect(liveUsageFor(S1)).toBeNull();
  });

  it('flushPendingLiveUsage bekleyen değeri hemen yazar', () => {
    beginLiveUsage(S1);
    pushLiveText(S1, 'abcd'.repeat(30));
    flushPendingLiveUsage();
    expect(liveUsageFor(S1)!.output).toBe(30);
  });

  it('kayıt yokken delta/reconcile çağrıları güvenli (no-op)', () => {
    pushLiveText('bilinmeyen', 'abcd');
    reconcileLiveUsage('bilinmeyen', { input: 10, output: 5 });
    endLiveUsage('bilinmeyen');
    expect(liveUsageFor('bilinmeyen')).toBeNull();
    expect(liveUsageFor(null)).toBeNull();
  });
});
