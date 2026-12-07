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
});
