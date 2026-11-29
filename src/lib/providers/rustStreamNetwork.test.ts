import { beforeEach, describe, expect, it, vi } from 'vitest';

const invokeMock = vi.fn(async () => undefined);

vi.mock('@tauri-apps/api/core', () => ({
  Channel: class {
    constructor(public cb: (ev: unknown) => void) {}
  },
  invoke: () => invokeMock(),
}));

import { NetworkStreamError } from './common';
import { streamAnthropicViaRust } from './rustStream';

const baseArgs = {
  apiKey: 'k',
  model: 'm',
  messages: [{ role: 'user', content: 'selam' }],
  onChunk: () => {},
};

describe('Rust proxy ağ hataları faz ile sınıflandırılır', () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it('ag hatasi: → before-response', async () => {
    invokeMock.mockRejectedValueOnce(new Error('ag hatasi: connection reset'));
    const err = await streamAnthropicViaRust(baseArgs).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(NetworkStreamError);
    expect((err as NetworkStreamError).phase).toBe('before-response');
  });

  it('akış hatası: → mid-stream', async () => {
    invokeMock.mockRejectedValueOnce(new Error('akış hatası: connection reset'));
    const err = await streamAnthropicViaRust(baseArgs).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(NetworkStreamError);
    expect((err as NetworkStreamError).phase).toBe('mid-stream');
  });

  it('HTTP hatası ProviderError olarak kalır', async () => {
    invokeMock.mockRejectedValueOnce(new Error('http 429: slow down'));
    const err = await streamAnthropicViaRust(baseArgs).catch((e: unknown) => e);
    expect(err).not.toBeInstanceOf(NetworkStreamError);
    expect(err).toMatchObject({ name: 'ProviderError', status: 429 });
  });
});
