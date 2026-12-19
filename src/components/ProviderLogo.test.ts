import { describe, expect, it } from 'vitest';
import { PROVIDER_IDS } from '../lib/providers';
import { PROVIDER_LOGOS } from './providerLogoPaths';

describe('sağlayıcı logo kaydı', () => {
  it('EVREN dışındaki tüm sağlayıcıların logo yolu vardır', () => {
    for (const p of PROVIDER_IDS) {
      if (p === 'evren') continue;
      const mark = PROVIDER_LOGOS[p];
      expect(mark, p).toBeDefined();
      expect(mark?.path.length ?? 0, p).toBeGreaterThan(20);
    }
  });

  it('EVREN logo yolu kullanmaz (metin wordmark)', () => {
    expect(PROVIDER_LOGOS.evren).toBeUndefined();
  });

  it('bilinmeyen sağlayıcı için kayıt dönmez', () => {
    expect(PROVIDER_LOGOS.unknown).toBeUndefined();
  });
});
