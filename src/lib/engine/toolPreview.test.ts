import { describe, expect, it } from 'vitest';
import { previewArgs, toolTarget } from './toolPreview';

describe('toolPreview (Faz 2 LSP)', () => {
  it('LSP araçlarında hedef yol:satır:sütun olarak gösterilir', () => {
    expect(toolTarget('lsp_definition', { path: 'src/a.ts', line: 4, column: 7 })).toBe(
      'src/a.ts:4:7',
    );
    expect(toolTarget('lsp_hover', { path: 'src/a.ts', line: 1, column: 2 })).toBe('src/a.ts:1:2');
    expect(toolTarget('lsp_diagnostics', { path: 'src/a.ts' })).toBe('src/a.ts');
  });

  it('bilinmeyen araçta k=v önizlemesine düşer', () => {
    expect(previewArgs({ a: 1, b: 'x' })).toBe('a=1 b=x');
  });
});
