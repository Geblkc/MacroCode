import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  type Cb = (ev: unknown) => void;
  const channels: Array<{ cb: Cb }> = [];
  const invoke = vi.fn<(cmd: string, args?: unknown) => Promise<void>>();
  return { channels, invoke };
});

vi.mock('@tauri-apps/api/core', () => ({
  Channel: class {
    constructor(public cb: (ev: unknown) => void) {
      mocks.channels.push(this);
    }
  },
  invoke: (...args: unknown[]) => mocks.invoke(...(args as [string, unknown])),
}));

import { rustFetch } from './rustFetch';
import { NetworkStreamError } from './common';

/** Rust isteği hiç bitmesin (akış açık kalsın). */
const hang = () => new Promise<void>(() => {});

describe('rustFetch — proxy hata olayları (Faz 2)', () => {
  beforeEach(() => {
    mocks.channels.length = 0;
    mocks.invoke.mockReset();
  });

  it('meta sonrası `k:error` olayı mid-stream NetworkStreamError olur', async () => {
    mocks.invoke.mockImplementation(hang);
    const p = rustFetch('https://evren-llmapi.ssyz.org.tr/v1/chat/completions');
    const channel = mocks.channels[0];
    channel.cb({ k: 'meta', status: 200, headers: {} });
    const res = await p;
    const reader = res.body!.getReader();

    channel.cb({ k: 'data', text: 'data: {"x":1}\n' });
    expect(new TextDecoder().decode((await reader.read()).value)).toContain('data:');

    channel.cb({ k: 'error', error: 'proxy: yanit boyutu siniri asildi' });
    await expect(reader.read()).rejects.toMatchObject({
      name: 'NetworkStreamError',
      phase: 'mid-stream',
    });
  });

  it('meta sonrası invoke reddi (`akış hatası:`) mid-stream olarak sınıflanır', async () => {
    let rejectRun: (e: unknown) => void = () => {};
    mocks.invoke.mockImplementation(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectRun = reject;
        }),
    );
    const p = rustFetch('https://evren-llmapi.ssyz.org.tr/v1/chat/completions');
    const channel = mocks.channels[0];
    channel.cb({ k: 'meta', status: 200, headers: {} });
    const res = await p;
    const reader = res.body!.getReader();

    rejectRun('akış hatası: error decoding response body → operation timed out');
    const err = await reader.read().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(NetworkStreamError);
    expect((err as NetworkStreamError).phase).toBe('mid-stream');
    expect((err as Error).message).toContain('operation timed out');
  });

  it('meta öncesi `ag hatasi:` before-response olur', async () => {
    mocks.invoke.mockRejectedValue('ag hatasi: dns error');
    const err = await rustFetch('https://evren-llmapi.ssyz.org.tr/v1/models').catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(NetworkStreamError);
    expect((err as NetworkStreamError).phase).toBe('before-response');
  });

  it('meta öncesi `k:error` olayı bekleyen isteği reddeder', async () => {
    mocks.invoke.mockImplementation(hang);
    const p = rustFetch('https://evren-llmapi.ssyz.org.tr/v1/models');
    mocks.channels[0].cb({ k: 'error', error: 'proxy: yanit boyutu siniri asildi' });
    const err = await p.catch((e: unknown) => e);
    expect(err).toBeInstanceOf(NetworkStreamError);
    expect((err as NetworkStreamError).phase).toBe('before-response');
  });
});
