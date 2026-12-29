import { describe, expect, it } from 'vitest';
import { PROVIDER_IDS } from '../lib/providers';
import {
  APP_LOGO_MARK,
  APP_LOGO_PROVIDERS,
  PROVIDER_LOGOS,
  PROVIDER_WORDMARKS,
} from './providerLogoPaths';

describe('sağlayıcı logo kaydı', () => {
  it("her sağlayıcının bir logo yolu, uygulama logosu ya da metin wordmark'ı vardır", () => {
    for (const p of PROVIDER_IDS) {
      const mark = PROVIDER_LOGOS[p];
      const appLogo = (APP_LOGO_PROVIDERS as readonly string[]).includes(p);
      const wordmark = PROVIDER_WORDMARKS[p];

      if (mark) {
        expect(mark.path.length, p).toBeGreaterThan(20);
      } else if (appLogo) {
        expect(APP_LOGO_MARK.path.length, p).toBeGreaterThan(20);
      } else {
        expect(wordmark, p).toBeTruthy();
        expect(wordmark?.trim().length ?? 0, p).toBeGreaterThan(0);
      }
    }
  });

  it('EVREN logo yolu kullanmaz (metin wordmark)', () => {
    expect(PROVIDER_LOGOS.evren).toBeUndefined();
    expect(APP_LOGO_PROVIDERS).not.toContain('evren');
    expect(PROVIDER_WORDMARKS.evren).toBe('EVREN');
  });

  it('yalnızca EVREN metin wordmark kullanır', () => {
    expect(Object.keys(PROVIDER_WORDMARKS)).toEqual(['evren']);
  });

  it('gerçek amblemi olmayan sağlayıcılar uygulama logosunu kullanır', () => {
    for (const p of ['abacus', 'bedrock', 'commandcode', 'deepinfra', 'kilogateway']) {
      expect(APP_LOGO_PROVIDERS, p).toContain(p);
      expect(PROVIDER_LOGOS[p], p).toBeUndefined();
    }
    expect(APP_LOGO_MARK.stroke).toBe(true);
  });

  it('bilinmeyen sağlayıcı için kayıt dönmez', () => {
    expect(PROVIDER_LOGOS.unknown).toBeUndefined();
    expect(PROVIDER_WORDMARKS.unknown).toBeUndefined();
  });
});
