import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ToolCall } from '../types';

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => invokeMock(...(args as [string])),
}));

import { toolLspDefinition, toolLspDiagnostics, toolLspHover, toolLspReferences } from './lsp';

const call = (name: string, args: Record<string, unknown>): ToolCall => ({
  id: 'l1',
  name,
  args,
});

describe('Faz 2 — LSP araçları', () => {
  beforeEach(() => {
    invokeMock.mockReset();
    vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('tanılamaları konum + önem + mesaj olarak biçimlendirir', async () => {
    invokeMock.mockResolvedValue({
      path: 'src/a.ts',
      server: 'typescript',
      language: 'typescript',
      pending: false,
      diagnostics: [
        {
          path: 'src/a.ts',
          line: 3,
          column: 5,
          end_line: 3,
          end_column: 9,
          severity: 'error',
          message: 'Type mismatch',
          code: 'TS2322',
          source: 'ts',
        },
      ],
    });
    const out = await toolLspDiagnostics(
      '/tmp',
      call('lsp_diagnostics', { path: 'src/a.ts', waitMs: 1200 }),
    );
    expect(invokeMock).toHaveBeenCalledWith('lsp_diagnostics', {
      root: '/tmp',
      path: 'src/a.ts',
      waitMs: 1200,
    });
    expect(out).toContain('src/a.ts:3:5 error: Type mismatch [TS2322] (ts)');
  });

  it('boş tanılamada uygun mesajı döner', async () => {
    invokeMock.mockResolvedValue({
      path: 'src/a.ts',
      server: 'typescript',
      language: 'typescript',
      pending: true,
      diagnostics: [],
    });
    const out = await toolLspDiagnostics('/tmp', call('lsp_diagnostics', { path: 'src/a.ts' }));
    expect(out).toContain('pending');
  });

  it('definition konumlarını listeler', async () => {
    invokeMock.mockResolvedValue([
      { path: 'src/b.ts', line: 10, column: 2, end_line: 10, end_column: 8 },
    ]);
    const out = await toolLspDefinition(
      '/tmp',
      call('lsp_definition', { path: 'src/a.ts', line: 4, column: 7 }),
    );
    expect(invokeMock).toHaveBeenCalledWith('lsp_definition', {
      root: '/tmp',
      path: 'src/a.ts',
      line: 4,
      column: 7,
    });
    expect(out).toBe('src/b.ts:10:2');
  });

  it('references includeDeclaration değerini geçirir', async () => {
    invokeMock.mockResolvedValue([]);
    const out = await toolLspReferences(
      '/tmp',
      call('lsp_references', {
        path: 'src/a.ts',
        line: 1,
        column: 1,
        includeDeclaration: false,
      }),
    );
    expect(invokeMock).toHaveBeenCalledWith('lsp_references', {
      root: '/tmp',
      path: 'src/a.ts',
      line: 1,
      column: 1,
      includeDeclaration: false,
    });
    expect(out).toContain('referans');
  });

  it('hover metnini ve konumunu birleştirir', async () => {
    invokeMock.mockResolvedValue({
      text: 'const x: number',
      location: { path: 'src/a.ts', line: 1, column: 7, end_line: 1, end_column: 8 },
    });
    const out = await toolLspHover(
      '/tmp',
      call('lsp_hover', { path: 'src/a.ts', line: 1, column: 7 }),
    );
    expect(out).toBe('const x: number\n— src/a.ts:1:7');
  });

  it('yasaklı yolu LSP çağrısı yapmadan reddeder', async () => {
    await expect(
      toolLspDiagnostics('/tmp', call('lsp_diagnostics', { path: '.env' })),
    ).rejects.toThrow();
    expect(invokeMock).not.toHaveBeenCalled();
  });
});
