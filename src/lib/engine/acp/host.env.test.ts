import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { invokeMock, channels } = vi.hoisted(() => ({
  invokeMock: vi.fn(),
  channels: [] as Array<{ cb: (ev: unknown) => void }>,
}));

vi.mock('@tauri-apps/api/core', () => ({
  Channel: class {
    constructor(public cb: (ev: unknown) => void) {
      channels.push(this);
    }
  },
  invoke: (...args: unknown[]) => invokeMock(...(args as [string])),
}));

import { defaultAcpHostImpl } from './host';

const EXEC_OUT = {
  stdout: 'ok\n',
  stderr: '',
  code: 0,
  truncated: false,
};

/**
 * #6 — ACP `terminal/create` env listesi gerçek Tauri uygulayıcısında
 * `exec_cmd_stream`'e aktarılmalı (önce sessizce yok sayılıyordu).
 */
describe('defaultAcpHostImpl.exec — env aktarımı', () => {
  beforeEach(() => {
    invokeMock.mockReset();
    invokeMock.mockResolvedValue(EXEC_OUT);
    channels.length = 0;
    vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const baseOpts = {
    runId: 'acp-term-1',
    command: 'env',
    args: [] as string[],
    cwd: '',
    root: '/work/proje',
  };

  it('env değişkenleri invoke payloadına geçirilir', async () => {
    const impl = defaultAcpHostImpl({ value: '/work/proje' });
    await impl.exec({ ...baseOpts, env: { FOO: 'bar', BAR: 'baz' } });
    expect(invokeMock).toHaveBeenCalledWith(
      'exec_cmd_stream',
      expect.objectContaining({ env: { FOO: 'bar', BAR: 'baz' } }),
    );
  });

  it('env boşsa null geçirilir (mevcut ortam devralınır)', async () => {
    const impl = defaultAcpHostImpl({ value: '/work/proje' });
    await impl.exec({ ...baseOpts, env: {} });
    expect(invokeMock).toHaveBeenCalledWith(
      'exec_cmd_stream',
      expect.objectContaining({ env: null }),
    );
  });
});
