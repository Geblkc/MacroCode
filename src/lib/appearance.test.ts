import { describe, expect, it } from 'vitest';
import {
  DEFAULT_APPEARANCE,
  appearanceAttrs,
  appearanceVars,
  applyAppearance,
  clampBlur,
  clampOpacity,
  cssBackgroundImage,
  normalizeAppearance,
  normalizeBackgroundImage,
} from './appearance';

const IMG = 'data:image/webp;base64,UklGRhIAAABXRUJQ';

describe('appearance — normalizasyon', () => {
  it('boş/bozuk kayıt varsayılanlara döner', () => {
    expect(normalizeAppearance(null)).toEqual(DEFAULT_APPEARANCE);
    expect(normalizeAppearance({})).toEqual(DEFAULT_APPEARANCE);
    expect(
      normalizeAppearance({
        chatBackground: 'bogus',
        chatBackgroundColor: 42,
        motionLevel: 'turbo',
        messageAnimation: 'spin',
      }),
    ).toEqual(DEFAULT_APPEARANCE);
  });

  it('geçerli değerleri korur, sınırları kırpar', () => {
    const a = normalizeAppearance({
      chatBackground: 'neon',
      chatBackgroundColor: 'magenta',
      chatBackgroundOpacity: 999,
      chatBackgroundBlur: -5,
      motionLevel: 'subtle',
      messageAnimation: 'slide',
      backgroundImage: IMG,
    });
    expect(a.chatBackground).toBe('neon');
    expect(a.chatBackgroundColor).toBe('magenta');
    expect(a.chatBackgroundOpacity).toBe(100);
    expect(a.chatBackgroundBlur).toBe(0);
    expect(a.motionLevel).toBe('subtle');
    expect(a.messageAnimation).toBe('slide');
    expect(a.backgroundImage).toBe(IMG);
  });

  it('yeni arka plan ve mesaj animasyonlarını kabul eder', () => {
    for (const bg of ['waves', 'rain', 'spotlight'] as const) {
      expect(normalizeAppearance({ chatBackground: bg }).chatBackground).toBe(bg);
    }
    expect(normalizeAppearance({ messageAnimation: 'blur' }).messageAnimation).toBe('blur');
  });

  it('sayısal olmayan opaklık/bulanıklık varsayılana döner', () => {
    const a = normalizeAppearance({ chatBackgroundOpacity: 'x', chatBackgroundBlur: NaN });
    expect(a.chatBackgroundOpacity).toBe(DEFAULT_APPEARANCE.chatBackgroundOpacity);
    expect(a.chatBackgroundBlur).toBe(DEFAULT_APPEARANCE.chatBackgroundBlur);
  });

  it('clamp yardımcıları aralığı uygular', () => {
    expect(clampOpacity(-10)).toBe(0);
    expect(clampOpacity(50.4)).toBe(50);
    expect(clampBlur(100)).toBe(24);
    expect(clampBlur(2.6)).toBe(3);
  });

  it('yalnız güvenli görsel data URL’lerini kabul eder', () => {
    expect(normalizeBackgroundImage(IMG)).toBe(IMG);
    expect(normalizeBackgroundImage('javascript:alert(1)')).toBe('');
    expect(normalizeBackgroundImage('https://example.com/a.png')).toBe('');
    expect(normalizeBackgroundImage('data:image/svg+xml;base64,PHN2Zz4=')).toBe('');
    expect(normalizeBackgroundImage('x'.repeat(600_000))).toBe('');
  });
});

describe('appearance — CSS çıktısı', () => {
  it('nitelikler data-motion / data-msg-anim / arka planı taşır', () => {
    expect(appearanceAttrs(DEFAULT_APPEARANCE)).toEqual({
      'data-motion': 'full',
      'data-msg-anim': 'rise',
      'data-chat-bg': 'none',
      'data-chat-bg-color': 'accent',
    });
  });

  it('ilk kurulum varsayılanı düz koyu (siyah) arka plandır', () => {
    expect(DEFAULT_APPEARANCE.chatBackground).toBe('none');
    expect(normalizeAppearance({ chatBackground: 'bilinmeyen' }).chatBackground).toBe('none');
    expect(normalizeAppearance(undefined).chatBackground).toBe('none');
  });

  it('değişkenler opaklık (birimsiz), blur (px) ve güvenli url üretir', () => {
    const vars = appearanceVars({
      ...DEFAULT_APPEARANCE,
      chatBackgroundOpacity: 40,
      chatBackgroundBlur: 8,
      backgroundImage: IMG,
    });
    expect(vars['--chat-bg-opacity']).toBe('0.4');
    expect(vars['--chat-bg-blur']).toBe('8px');
    expect(vars['--chat-bg-image']).toBe(`url("${IMG}")`);
    expect(cssBackgroundImage('javascript:x')).toBe('none');
  });

  it('applyAppearance köke nitelik ve değişken yazar', () => {
    const attrs: Record<string, string> = {};
    const props: Record<string, string> = {};
    const root = {
      setAttribute: (k: string, v: string) => {
        attrs[k] = v;
      },
      style: {
        setProperty: (k: string, v: string) => {
          props[k] = v;
        },
      },
    };
    applyAppearance(root, {
      ...DEFAULT_APPEARANCE,
      chatBackground: 'grid',
      motionLevel: 'subtle',
      messageAnimation: 'fade',
    });
    expect(attrs['data-chat-bg']).toBe('grid');
    expect(attrs['data-motion']).toBe('subtle');
    expect(attrs['data-msg-anim']).toBe('fade');
    expect(props['--chat-bg-opacity']).toBe('0.55');
    expect(props['--chat-bg-image']).toBe('none');
  });
});
