import { describe, expect, it } from 'vitest';
import { PROVIDER_IDS } from '../lib/providers';
import { PROVIDER_LOGOS, PROVIDER_WORDMARKS } from './providerLogoPaths';

describe('sağlayıcı logo kaydı', () => {
  it("her sağlayıcının bir logo yolu ya da metin wordmark'ı vardır", () => {
    for (const p of PROVIDER_IDS) {
      const mark = PROVIDER_LOGOS[p];
      const wordmark = PROVIDER_WORDMARKS[p];

      if (mark) {
        expect(mark.path.length, p).toBeGreaterThan(20);
      } else {
        expect(wordmark, p).toBeTruthy();
        expect(wordmark?.trim().length ?? 0, p).toBeGreaterThan(0);
      }
    }
  });

  it('EVREN logo yolu kullanmaz (metin wordmark)', () => {
    expect(PROVIDER_LOGOS.evren).toBeUndefined();
    expect(PROVIDER_WORDMARKS.evren).toBe('EVREN');
  });

  it('bilinmeyen sağlayıcı için kayıt dönmez', () => {
    expect(PROVIDER_LOGOS.unknown).toBeUndefined();
    expect(PROVIDER_WORDMARKS.unknown).toBeUndefined();
  });
});
