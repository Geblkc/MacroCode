import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ToolCall } from '../types';

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => invokeMock(...(args as [string])),
}));

import { toolGrep, toolReadFile, toolReadFiles } from './fs';

const call = (path: string, extra: Record<string, unknown> = {}): ToolCall => ({
  id: 'r1',
  name: 'read_file',
  args: { path, ...extra },
});

describe('read_file output pagination', () => {
  beforeEach(() => {
    invokeMock.mockReset();
    vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('artifact sayfa imlecini modele yapılandırılmış olarak aktarır', async () => {
    invokeMock.mockResolvedValue({
      content: 'first page',
      truncated: true,
      next_offset: 4,
      next_column: 2,
      total_lines: 20,
      artifact: true,
    });

    const out = await toolReadFile(
      '/tmp',
      call('.macrocode/tool-outputs/tool-output-abc.log', { offset: 1, column: 1, limit: 2 }),
    );
    expect(out).toContain('[read_file truncated; next_offset=4; next_column=2; total_lines=20]');
    expect(out).toContain(
      'read_more=read_file(path=".macrocode/tool-outputs/tool-output-abc.log", offset=4, column=2, limit=2)',
    );
    expect(invokeMock).toHaveBeenCalledWith(
      'read_file',
      expect.objectContaining({
        path: '.macrocode/tool-outputs/tool-output-abc.log',
        offset: 1,
        column: 1,
        limit: 2,
      }),
    );
  });

  it('normal dosyada da devam imlecini gösterir', async () => {
    invokeMock.mockResolvedValue({
      content: 'a\nb',
      truncated: true,
      next_offset: 3,
      next_column: null,
      total_lines: 5,
      artifact: false,
    });
    const out = await toolReadFile('/tmp', call('src/a.ts', { limit: 2 }));
    expect(out).toContain('next_offset=3');
    expect(out).toContain('read_more=read_file(path="src/a.ts", offset=3, column=1, limit=2)');
  });

  it('devam imleci olmayan byte sınırlı sayfada yanlış read_more üretmez', async () => {
    invokeMock.mockResolvedValue({
      content: 'partial',
      truncated: true,
      next_offset: null,
      next_column: null,
      total_lines: 5,
      artifact: false,
    });
    const out = await toolReadFile('/tmp', call('src/a.ts', { limit: 2 }));
    expect(out).toContain('read_more=unavailable (file size limit reached)');
    expect(out).not.toContain('read_more=read_file');
  });

  it('dosya içeriği benzer bir marker içerse bile gerçek cursor bilgisini ekler', async () => {
    invokeMock.mockResolvedValue({
      content: '[read_file truncated; next_offset=99]',
      truncated: true,
      next_offset: 4,
      next_column: null,
      total_lines: 8,
      artifact: true,
    });
    const out = await toolReadFile(
      '/tmp',
      call('.macrocode/tool-outputs/tool-output-abc.log', { limit: 2 }),
    );
    expect(out).toContain('[read_file truncated; next_offset=4; total_lines=8]');
    expect(out).toContain(
      'read_more=read_file(path=".macrocode/tool-outputs/tool-output-abc.log", offset=4, column=1, limit=2)',
    );
  });

  it('geçersiz sayfa parametrelerini backend ile aynı aralığa normalize eder', async () => {
    invokeMock.mockResolvedValue({
      content: 'ok',
      truncated: false,
      next_offset: null,
      next_column: null,
      total_lines: 1,
      artifact: false,
    });
    await toolReadFile('/tmp', call('src/a.ts', { limit: -5, offset: -2, column: 0 }));
    expect(invokeMock).toHaveBeenCalledWith(
      'read_file',
      expect.objectContaining({ limit: 1, offset: 1, column: 1 }),
    );
  });

  it('limit verilmezse 2000 satır ister ve üst sınırı uygular', async () => {
    invokeMock.mockResolvedValue({
      content: 'ok',
      truncated: false,
      next_offset: null,
      next_column: null,
      total_lines: 1,
      artifact: false,
    });
    await toolReadFile('/tmp', call('src/a.ts'));
    expect(invokeMock).toHaveBeenLastCalledWith(
      'read_file',
      expect.objectContaining({ limit: 2_000 }),
    );
    await toolReadFile('/tmp', call('src/a.ts', { limit: 99_999 }));
    expect(invokeMock).toHaveBeenLastCalledWith(
      'read_file',
      expect.objectContaining({ limit: 2_000 }),
    );
  });
});

describe('grep parametreleri', () => {
  beforeEach(() => {
    invokeMock.mockReset();
    vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('include, caseSensitive ve limit değerlerini backend’e geçirir', async () => {
    invokeMock.mockResolvedValue([{ path: 'src/a.ts', line: 3, text: 'needle' }]);
    const out = await toolGrep('/tmp', {
      id: 'g1',
      name: 'grep',
      args: { pattern: 'needle', include: '*.ts', caseSensitive: false, limit: 10 },
    });
    expect(out).toBe('src/a.ts:3: needle');
    expect(invokeMock).toHaveBeenCalledWith(
      'grep_files',
      expect.objectContaining({
        pattern: 'needle',
        include: '*.ts',
        caseSensitive: false,
        limit: 10,
      }),
    );
  });

  it('varsayılanlarda include/caseSensitive/limit göndermez', async () => {
    invokeMock.mockResolvedValue([]);
    await toolGrep('/tmp', { id: 'g2', name: 'grep', args: { pattern: 'x' } });
    const [, args] = invokeMock.mock.calls[0] as [string, Record<string, unknown>];
    expect(args).not.toHaveProperty('include');
    expect(args).not.toHaveProperty('caseSensitive');
    expect(args).not.toHaveProperty('limit');
  });
});

describe('read_files toplu okuma', () => {
  beforeEach(() => {
    invokeMock.mockReset();
    vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('birden çok dosyayı başlıklarla birleştirir, hatayı izole eder', async () => {
    invokeMock.mockImplementation(async (_cmd: string, args: { path: string }) => {
      if (args.path === 'bozuk.ts') throw new Error('okunamadı');
      return { content: `içerik:${args.path}`, truncated: false };
    });
    const out = await toolReadFiles('/tmp', {
      id: 'rf1',
      name: 'read_files',
      args: { paths: ['a.ts', 'bozuk.ts', 'b.ts', 'a.ts'] },
    });
    expect(out).toContain('=== a.ts ===\niçerik:a.ts');
    expect(out).toContain('=== b.ts ===\niçerik:b.ts');
    expect(out).toContain('=== bozuk.ts ===\n[error: okunamadı]');
    // Tekilleştirme: a.ts bir kez okunur.
    expect(invokeMock).toHaveBeenCalledTimes(3);
    expect(out.match(/=== a\.ts ===/g)?.length).toBe(1);
  });

  it('paths yoksa hata fırlatır', async () => {
    await expect(
      toolReadFiles('/tmp', { id: 'rf2', name: 'read_files', args: {} }),
    ).rejects.toThrow('paths gerekli');
  });
});
