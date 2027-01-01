import { describe, expect, it } from 'vitest';
import { composerMetaParts } from './composerMeta';
import type { ContextUsage } from './engine/contextUsage';

const ctx = (over: Partial<ContextUsage> = {}): ContextUsage => ({
  used: 12_400,
  window: 200_000,
  percent: 6,
  level: 'ok',
  compactAt: 75,
  estimated: false,
  ...over,
});

const base = {
  hasSession: true,
  totalTokens: 12_400,
  cost: 0.18,
  unpricedModels: 0,
  context: ctx(),
};

describe('composerMetaParts', () => {
  describe('oturum değişiklik özeti', () => {
    it('değişiklik varsa ilk parça olarak çizilir', () => {
      const parts = composerMetaParts({ ...base, diff: { add: 12, del: 3, files: 2 } });
      expect(parts[0]).toEqual({ kind: 'diff', add: 12, del: 3, files: 2 });
      expect(parts.map((p) => p.kind)).toEqual(['diff', 'context', 'tokens', 'cost']);
    });

    it('değişiklik yoksa (0/0) parça çizilmez', () => {
      expect(
        composerMetaParts({ ...base, diff: { add: 0, del: 0, files: 0 } }).some(
          (p) => p.kind === 'diff',
        ),
      ).toBe(false);
      expect(composerMetaParts(base).some((p) => p.kind === 'diff')).toBe(false);
    });

    it('bozuk (negatif/NaN) değerler parçayı çizmez', () => {
      const parts = composerMetaParts({
        ...base,
        diff: { add: Number.NaN, del: -4, files: -1 },
      });
      expect(parts.some((p) => p.kind === 'diff')).toBe(false);
    });

    it('dosya sayısı verilmezse 0 olur', () => {
      const parts = composerMetaParts({ ...base, diff: { add: 1, del: 0 } });
      expect(parts[0]).toEqual({ kind: 'diff', add: 1, del: 0, files: 0 });
    });
  });

  it('prototip satırını (bağlam · token · maliyet) sırayla üretir', () => {
    const parts = composerMetaParts(base);
    expect(parts.map((p) => p.kind)).toEqual(['context', 'tokens', 'cost']);
    expect(parts[0]).toMatchObject({ kind: 'context', percent: 6, level: 'ok' });
    expect(parts[1]).toMatchObject({ kind: 'tokens', tokens: 12_400 });
    expect(parts[2]).toMatchObject({ kind: 'cost', cost: 0.18, partial: false });
  });

  it('oturum yoksa hiçbir parça çizmez', () => {
    expect(composerMetaParts({ ...base, hasSession: false })).toEqual([]);
  });

  it('bağlam yüzdesi 0 ise bağlam parçası atlanır', () => {
    const parts = composerMetaParts({ ...base, context: ctx({ percent: 0, used: 0 }) });
    expect(parts.some((p) => p.kind === 'context')).toBe(false);
  });

  it('pencere bilinmiyorsa (window 0) bağlam parçası atlanır', () => {
    const parts = composerMetaParts({ ...base, context: ctx({ window: 0, percent: 40 }) });
    expect(parts.some((p) => p.kind === 'context')).toBe(false);
  });

  it('usage yoksa token parçası bağlam tahmininden beslenir', () => {
    const parts = composerMetaParts({
      ...base,
      totalTokens: 0,
      context: ctx({ used: 4_200, estimated: true }),
    });
    const tokens = parts.find((p) => p.kind === 'tokens');
    expect(tokens).toMatchObject({ tokens: 4_200 });
  });

  it('usage ve bağlam tahmini de yoksa token parçası çizilmez', () => {
    const parts = composerMetaParts({
      ...base,
      totalTokens: 0,
      cost: 0,
      context: null,
    });
    expect(parts).toEqual([]);
  });

  it('fiyatsız model varsa maliyet parçası "kısmi" işaretlenir', () => {
    const parts = composerMetaParts({ ...base, unpricedModels: 2 });
    expect(parts.find((p) => p.kind === 'cost')).toMatchObject({ partial: true });
  });

  it('maliyet 0 ise (fiyat yok) maliyet parçası çizilmez', () => {
    const parts = composerMetaParts({ ...base, cost: 0 });
    expect(parts.some((p) => p.kind === 'cost')).toBe(false);
  });

  it('bozuk (negatif/NaN) değerler çubuğu bozmaz', () => {
    const parts = composerMetaParts({
      hasSession: true,
      totalTokens: Number.NaN,
      cost: -5,
      unpricedModels: -1,
      context: ctx({ percent: Number.NaN, used: -1 }),
    });
    expect(parts).toEqual([]);
  });

  it('yüzde 100 üstü tavana kırpılır', () => {
    const parts = composerMetaParts({ ...base, context: ctx({ percent: 143, level: 'err' }) });
    expect(parts[0]).toMatchObject({ kind: 'context', percent: 100, level: 'err' });
  });

  it('uyarı/hata seviyesi bağlam parçasına taşınır', () => {
    const warn = composerMetaParts({ ...base, context: ctx({ percent: 80, level: 'warn' }) });
    expect(warn[0]).toMatchObject({ kind: 'context', level: 'warn' });
  });

  describe('canlı hız parçası (tok/s)', () => {
    it('akış yokken hız parçası çizilmez', () => {
      const none = composerMetaParts({ ...base, live: null });
      const absent = composerMetaParts(base);
      expect(none.some((p) => p.kind === 'speed')).toBe(false);
      expect(absent.some((p) => p.kind === 'speed')).toBe(false);
    });

    it('akış sürerken ölçülmüş hız token ile maliyet arasında çizilir', () => {
      const parts = composerMetaParts({
        ...base,
        live: { tokensPerSec: 42.6, active: true, estimated: true },
      });
      expect(parts.map((p) => p.kind)).toEqual(['context', 'tokens', 'speed', 'cost']);
      expect(parts[2]).toMatchObject({
        kind: 'speed',
        tokensPerSec: 42.6,
        active: true,
        estimated: true,
      });
    });

    it('hız henüz ölçülemediyse (null) ya da 0 ise parça atlanır', () => {
      const early = composerMetaParts({
        ...base,
        live: { tokensPerSec: null, active: true, estimated: true },
      });
      const zero = composerMetaParts({
        ...base,
        live: { tokensPerSec: 0, active: true, estimated: true },
      });
      expect(early.some((p) => p.kind === 'speed')).toBe(false);
      expect(zero.some((p) => p.kind === 'speed')).toBe(false);
    });

    it('bozuk (NaN/negatif) hız değeri çubuğu bozmaz', () => {
      const parts = composerMetaParts({
        ...base,
        live: { tokensPerSec: Number.NaN, active: true, estimated: true },
      });
      expect(parts.some((p) => p.kind === 'speed')).toBe(false);
    });

    it('akış bittiğinde (active false) ölçülmüş hız korunur, estimated bilgisi taşınır', () => {
      const parts = composerMetaParts({
        ...base,
        live: { tokensPerSec: 30, active: false, estimated: false },
      });
      const speed = parts.find((p) => p.kind === 'speed');
      expect(speed).toMatchObject({ kind: 'speed', active: false, estimated: false });
    });
  });
});
