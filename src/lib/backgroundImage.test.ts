import { describe, expect, it } from 'vitest';
import { BACKGROUND_IMAGE_MAX_BYTES, dataUrlBytes, fitWithin } from './backgroundImage';

describe('backgroundImage — saf yardımcılar', () => {
  it('fitWithin en-boy oranını korur, büyütmez', () => {
    expect(fitWithin(3200, 1600, 1600)).toEqual({ width: 1600, height: 800 });
    expect(fitWithin(800, 1200, 1600)).toEqual({ width: 800, height: 1200 });
    expect(fitWithin(0, 100, 1600)).toEqual({ width: 0, height: 0 });
  });

  it('dataUrlBytes base64 uzunluğunu bayta çevirir', () => {
    // 4 karakter = 3 bayt; "QUJD" = "ABC" (3 bayt).
    expect(dataUrlBytes('data:image/png;base64,QUJD')).toBe(3);
    expect(dataUrlBytes('data:image/png;base64,QUJB')).toBe(3);
    expect(dataUrlBytes('data:image/png;base64,QQ==')).toBe(1);
    expect(dataUrlBytes('bozuk')).toBe(0);
  });

  it('sıkıştırma sınırı makul bir bayt eşiğidir', () => {
    // 300 KB altı tipik bir WebP için yeterli, localStorage kotasını şişirmez.
    expect(BACKGROUND_IMAGE_MAX_BYTES).toBe(300 * 1024);
  });
});
