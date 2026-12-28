import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '../types';

const mocks = vi.hoisted(() => ({ store: new Map<string, string>() }));

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (cmd: string, args: Record<string, unknown>) => {
    if (cmd === 'image_put') {
      mocks.store.set(String(args.id), String(args.data));
      return null;
    }
    if (cmd === 'image_get') return mocks.store.get(String(args.id)) ?? null;
    if (cmd === 'image_delete') return mocks.store.delete(String(args.id));
    throw new Error(`beklenmeyen komut: ${cmd}`);
  }),
}));

import {
  __resetImageRefCache,
  hasInlineImages,
  hydrateSessionImages,
  refImagesAsync,
  refSessionImages,
  resolveImageAsync,
  resolveImagesAsync,
} from './imageDepot';

const IMG_A = 'data:image/jpeg;base64,QUFB';
const IMG_B = 'data:image/png;base64,QkJC';

function sessionWith(images: string[]): Session {
  return {
    id: 's1',
    name: 'görselli',
    createdAt: 1,
    updatedAt: 1,
    messages: [
      { id: 'm1', role: 'user', content: 'bak', timestamp: 1, images },
      { id: 'm2', role: 'assistant', content: 'gördüm', timestamp: 2 },
    ],
    provider: 'anthropic',
    model: 'claude',
    systemPrompt: '',
  };
}

beforeEach(() => {
  mocks.store.clear();
  __resetImageRefCache();
  vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('imageDepot — Faz 10 disk deposu (Tauri)', () => {
  it('putImageAsync diske yazar, resolveImageAsync geri okur', async () => {
    const ref = await refImagesAsync([IMG_A]);
    expect(ref).toHaveLength(1);
    expect(ref[0]).toMatch(/^img:/);
    expect(mocks.store.get(ref[0])).toBe(IMG_A);
    await expect(resolveImageAsync(ref[0])).resolves.toBe(IMG_A);
    // Data URL zaten çözülmüş sayılır (diske dokunmaz).
    await expect(resolveImageAsync(IMG_B)).resolves.toBe(IMG_B);
    // Bilinmeyen referans → null.
    await expect(resolveImageAsync('img:bilinmeyen')).resolves.toBeNull();
  });

  it('refImagesAsync aynı içerik için aynı referansı üretir (idempotent)', async () => {
    const first = await refImagesAsync([IMG_A, IMG_A]);
    expect(first[0]).toBe(first[1]);
    const again = await refImagesAsync([first[0], IMG_B]);
    expect(again[0]).toBe(first[0]);
    expect(mocks.store.size).toBe(2);
  });

  it('resolveImagesAsync sırayı korur, çözülemeyeni atlar', async () => {
    const refs = await refImagesAsync([IMG_A, IMG_B]);
    const out = await resolveImagesAsync([refs[1], 'img:yok', refs[0]]);
    expect(out).toEqual([IMG_B, IMG_A]);
  });

  it('hydrateSessionImages referansları çözer, orijinali değiştirmez', async () => {
    const refs = await refImagesAsync([IMG_A]);
    const s = sessionWith(refs);
    const hydrated = await hydrateSessionImages(s);
    expect(hydrated.messages[0].images).toEqual([IMG_A]);
    expect(hydrated.messages[1].content).toBe('gördüm');
    // Orijinal oturumda referans kalır (bellek sözleşmesi).
    expect(s.messages[0].images).toEqual(refs);
  });

  it('refSessionImages data URL görselleri diske taşır, tekrar çağrı aynı referansı döner', async () => {
    const s = sessionWith([IMG_A, IMG_B]);
    expect(hasInlineImages(s.messages)).toBe(true);
    const migrated = await refSessionImages(s);
    expect(migrated).not.toBe(s);
    expect(migrated.messages[0].images?.every((v) => v.startsWith('img:'))).toBe(true);
    expect(hasInlineImages(migrated.messages)).toBe(false);
    expect(mocks.store.size).toBe(2);
    // Zaten referans olan oturumda kopya/disk işi yok.
    const again = await refSessionImages(migrated);
    expect(again).toBe(migrated);
  });
});
