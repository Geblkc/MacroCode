import { describe, expect, it, beforeEach } from 'vitest';
import {
  createAcpHost,
  isJailedPath,
  toWorkspaceRelative,
  type AcpHostImpl,
  type AcpExecOptions,
} from './host';

describe('ACP host — workspace jail yolu', () => {
  it('kök içi mutlak yolu göreli yola çevirir', () => {
    expect(toWorkspaceRelative('/work/proje', '/work/proje/src/a.ts')).toBe('src/a.ts');
  });

  it('kökün kendisi "." olur', () => {
    expect(toWorkspaceRelative('/work/proje', '/work/proje')).toBe('.');
    expect(toWorkspaceRelative('/work/proje/', '/work/proje')).toBe('.');
  });

  it('kök dışındaki yolu reddeder', () => {
    expect(toWorkspaceRelative('/work/proje', '/etc/passwd')).toBeNull();
    expect(toWorkspaceRelative('/work/proje', '/work/baska/a.ts')).toBeNull();
  });

  it('önek-karışan kardeş dizini kabul etmez', () => {
    // `/work/proje2` → `/work/proje` köküne göre jail dışıdır.
    expect(toWorkspaceRelative('/work/proje', '/work/proje2/a.ts')).toBeNull();
  });

  it('ters bölü (Windows) normalize edilir', () => {
    expect(toWorkspaceRelative('C:\\work\\proje', 'C:\\work\\proje\\src\\a.ts')).toBe('src/a.ts');
  });

  it('Windows kökte büyük/küçük harf duyarsız', () => {
    expect(toWorkspaceRelative('C:\\Work\\Proje', 'c:\\work\\proje\\a.ts')).toBe('a.ts');
  });

  it('.. segmenti içeren yolu reddeder', () => {
    expect(toWorkspaceRelative('/work/proje', '/work/proje/../etc/passwd')).toBeNull();
  });

  it('boş girdi → null', () => {
    expect(toWorkspaceRelative('', '/a')).toBeNull();
    expect(toWorkspaceRelative('/work', '')).toBeNull();
  });

  it('isJailedPath kısayolu', () => {
    expect(isJailedPath('/work/proje', '/work/proje/a')).toBe(true);
    expect(isJailedPath('/work/proje', '/etc/passwd')).toBe(false);
  });
});

// ── Host istek yönlendirmesi (sahte uygulayıcılarla) ─────────────────────

interface FakeClient {
  handlers: Map<string, (params: unknown) => Promise<unknown>>;
  setRequestHandler(method: string, h: (params: unknown) => Promise<unknown>): void;
}

function fakeClient(): FakeClient {
  const handlers = new Map<string, (params: unknown) => Promise<unknown>>();
  return {
    handlers,
    setRequestHandler(method, h) {
      handlers.set(method, h);
    },
  };
}

let execs: AcpExecOptions[] = [];
let cancels: string[] = [];

function fakeImpl(overrides: Partial<AcpHostImpl> = {}): AcpHostImpl {
  return {
    async readFile(relPath, line, limit) {
      const full = `satır1\nsatır2\nsatır3\n${relPath}`;
      if (line === undefined && limit === undefined) return { content: full };
      const lines = full.split('\n');
      const start = Math.max(0, (line ?? 1) - 1);
      return { content: lines.slice(start, start + (limit ?? lines.length)).join('\n') };
    },
    async writeFile() {
      return;
    },
    async exec(opts) {
      execs.push(opts);
      opts.onData?.('stdout', 'çıktı');
      return { output: 'çıktı', exitCode: 0, truncated: false, cancelled: false, timedOut: false };
    },
    async cancelExec(runId) {
      cancels.push(runId);
    },
    ...overrides,
  };
}

beforeEach(() => {
  execs = [];
  cancels = [];
});

describe('ACP host — fs/*', () => {
  it('fs/read_text_file kök içi yolu okur', async () => {
    const client = fakeClient();
    createAcpHost({ root: '/work/proje', allowTerminal: true, impl: fakeImpl() }).attach(client);
    const h = client.handlers.get('fs/read_text_file');
    expect(h).toBeTruthy();
    const res = await h?.({ sessionId: 's', path: '/work/proje/src/a.ts' });
    expect(res).toEqual({ content: 'satır1\nsatır2\nsatır3\nsrc/a.ts' });
  });

  it('fs/read_text_file line/limit uygular', async () => {
    const client = fakeClient();
    createAcpHost({ root: '/work/proje', allowTerminal: true, impl: fakeImpl() }).attach(client);
    const res = await client.handlers.get('fs/read_text_file')?.({
      sessionId: 's',
      path: '/work/proje/a.ts',
      line: 2,
      limit: 2,
    });
    expect(res).toEqual({ content: 'satır2\nsatır3' });
  });

  it('fs/read_text_file kök dışı yolu reddeder', async () => {
    const client = fakeClient();
    createAcpHost({ root: '/work/proje', allowTerminal: true, impl: fakeImpl() }).attach(client);
    await expect(
      client.handlers.get('fs/read_text_file')?.({ sessionId: 's', path: '/etc/passwd' }),
    ).rejects.toMatchObject({ code: -32602 });
  });

  it('fs/write_text_file göreli yolla yazar', async () => {
    const client = fakeClient();
    let written: { rel: string; content: string } | null = null;
    const impl = fakeImpl({
      async writeFile(rel, content) {
        written = { rel, content };
      },
    });
    createAcpHost({ root: '/work/proje', allowTerminal: true, impl }).attach(client);
    await client.handlers.get('fs/write_text_file')?.({
      sessionId: 's',
      path: '/work/proje/src/a.ts',
      content: 'merhaba',
    });
    expect(written).toEqual({ rel: 'src/a.ts', content: 'merhaba' });
  });

  it('fs/write_text_file jail dışı yolu reddeder', async () => {
    const client = fakeClient();
    createAcpHost({ root: '/work/proje', allowTerminal: true, impl: fakeImpl() }).attach(client);
    await expect(
      client.handlers.get('fs/write_text_file')?.({
        sessionId: 's',
        path: '/home/user/.bashrc',
        content: 'x',
      }),
    ).rejects.toMatchObject({ code: -32602 });
  });

  it('fs/write_text_file content eksikse reddeder', async () => {
    const client = fakeClient();
    createAcpHost({ root: '/work/proje', allowTerminal: true, impl: fakeImpl() }).attach(client);
    await expect(
      client.handlers.get('fs/write_text_file')?.({ sessionId: 's', path: '/work/proje/a.ts' }),
    ).rejects.toMatchObject({ code: -32602 });
  });
});

describe('ACP host — terminal/*', () => {
  it('auto-read (allowTerminal=false) terminal isteğini reddeder', async () => {
    const client = fakeClient();
    createAcpHost({ root: '/work/proje', allowTerminal: false, impl: fakeImpl() }).attach(client);
    await expect(
      client.handlers.get('terminal/create')?.({ sessionId: 's', command: 'ls', args: [] }),
    ).rejects.toThrow(/kapalı/);
  });

  it('terminal/create → output → wait_for_exit akışı', async () => {
    const client = fakeClient();
    createAcpHost({ root: '/work/proje', allowTerminal: true, impl: fakeImpl() }).attach(client);
    const created = (await client.handlers.get('terminal/create')?.({
      sessionId: 's',
      command: 'npm',
      args: ['test'],
    })) as { terminalId: string };
    expect(created.terminalId).toMatch(/^acp-term-s-\d+$/);
    const out = await client.handlers.get('terminal/output')?.({ terminalId: created.terminalId });
    expect(out).toMatchObject({ output: 'çıktı', truncated: false });
    const exit = await client.handlers.get('terminal/wait_for_exit')?.({
      terminalId: created.terminalId,
    });
    expect(exit).toEqual({ exitCode: 0 });
  });

  it('terminal/create cwd jail dışıysa reddeder', async () => {
    const client = fakeClient();
    createAcpHost({ root: '/work/proje', allowTerminal: true, impl: fakeImpl() }).attach(client);
    await expect(
      client.handlers.get('terminal/create')?.({
        sessionId: 's',
        command: 'ls',
        args: [],
        cwd: '/etc',
      }),
    ).rejects.toMatchObject({ code: -32602 });
  });

  it('bilinmeyen terminalId → hata', async () => {
    const client = fakeClient();
    createAcpHost({ root: '/work/proje', allowTerminal: true, impl: fakeImpl() }).attach(client);
    await expect(
      client.handlers.get('terminal/output')?.({ terminalId: 'yok' }),
    ).rejects.toMatchObject({ code: -32602 });
  });

  it('terminal/kill cancelExec çağırır', async () => {
    const client = fakeClient();
    const impl = fakeImpl({
      async exec() {
        // asla bitmez: kill testi için beklemede kalır
        return new Promise<never>(() => {});
      },
    });
    createAcpHost({ root: '/work/proje', allowTerminal: true, impl }).attach(client);
    const created = (await client.handlers.get('terminal/create')?.({
      sessionId: 's',
      command: 'sleep',
      args: ['10'],
    })) as { terminalId: string };
    // kill: cancelExec çağrılır; exec hiç bitmediği için wait_for_exit beklemesin
    // diye kill'i await etmiyoruz — sadece cancel çağrıldığını doğrulayacağız.
    const killPromise = client.handlers.get('terminal/kill')?.({ terminalId: created.terminalId });
    void killPromise?.catch(() => {});
    await new Promise((r) => setTimeout(r, 0));
    expect(cancels).toContain(created.terminalId);
  });

  it('terminal/release kaydı siler', async () => {
    const client = fakeClient();
    createAcpHost({ root: '/work/proje', allowTerminal: true, impl: fakeImpl() }).attach(client);
    const created = (await client.handlers.get('terminal/create')?.({
      sessionId: 's',
      command: 'echo',
      args: ['x'],
    })) as { terminalId: string };
    await client.handlers.get('terminal/release')?.({ terminalId: created.terminalId });
    await expect(
      client.handlers.get('terminal/output')?.({ terminalId: created.terminalId }),
    ).rejects.toMatchObject({ code: -32602 });
  });

  it('terminal env listesi sözlüğe çevrilir ve exec çağrısına akar', async () => {
    const client = fakeClient();
    createAcpHost({ root: '/work/proje', allowTerminal: true, impl: fakeImpl() }).attach(client);
    await client.handlers.get('terminal/create')?.({
      sessionId: 's',
      command: 'env',
      args: [],
      env: [{ name: 'FOO', value: 'bar' }],
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(execs[0]?.env).toEqual({ FOO: 'bar' });
  });
});

describe('ACP host — dispose', () => {
  it('açık terminalleri iptal eder', async () => {
    const client = fakeClient();
    const host = createAcpHost({
      root: '/work/proje',
      allowTerminal: true,
      impl: fakeImpl({
        async exec() {
          return new Promise(() => {});
        },
      }),
    });
    host.attach(client);
    await client.handlers.get('terminal/create')?.({ sessionId: 's', command: 'sleep', args: [] });
    await host.dispose();
    expect(cancels.length).toBeGreaterThan(0);
  });
});
