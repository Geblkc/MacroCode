import { describe, expect, it } from 'vitest';
import { setToolRuntime } from '../../runtime';
import {
  applyPendingPatch,
  applySearchReplace,
  clearPending,
  contentHash,
  makePreview,
  patchIsStale,
  proposePatch,
  toolEditFile,
} from './patch';

describe('Faz D — patch', () => {
  it('diff önizleme üretir', () => {
    const p = makePreview('a.ts', 'line1\nline2\nline3', 'line1\nLINE2\nline3');
    expect(p).toContain('- line2');
    expect(p).toContain('+ LINE2');
  });

  describe('tazelik kontrolü (baseHash)', () => {
    it('contentHash deterministiktir, farklı içerikte farklıdır', () => {
      expect(contentHash('abc')).toBe(contentHash('abc'));
      expect(contentHash('abc')).not.toBe(contentHash('abd'));
      expect(contentHash('')).toBe(contentHash(''));
    });

    it('proposePatch öneri anındaki içeriğin hash ini kaydeder', () => {
      clearPending();
      const p = proposePatch('a.ts', 'yeni', 'eski içerik');
      expect(p.baseHash).toBe(contentHash('eski içerik'));
      expect(patchIsStale(p, 'eski içerik')).toBe(false);
      expect(patchIsStale(p, 'başka biri değiştirdi')).toBe(true);
      // baseHash yoksa kontrol atlanır (eski kayıtlar).
      expect(patchIsStale({ ...p, baseHash: undefined }, 'herhangi')).toBe(false);
    });

    it('dosya öneriden sonra değişmişse apply reddedilir', async () => {
      clearPending();
      const p = proposePatch('a.ts', 'yeni', 'eski');
      await expect(applyPendingPatch('/tmp', p.id, async () => 'arada değişti')).rejects.toThrow(
        /dosya değişti: a\.ts/,
      );
    });

    it('yeni dosya yaması: hedef arada oluştuysa apply reddedilir', async () => {
      clearPending();
      const p = proposePatch('yeni.ts', 'içerik', '');
      await expect(applyPendingPatch('/tmp', p.id, async () => 'zaten var')).rejects.toThrow(
        /dosya değişti/,
      );
    });

    it('içerik aynıysa tazelikten geçilir (sonraki Rust hatası yeterli)', async () => {
      clearPending();
      const p = proposePatch('a.ts', 'yeni', 'eski');
      const err = await applyPendingPatch('/tmp', p.id, async () => 'eski').catch(
        (e: unknown) => e,
      );
      expect(err).toBeInstanceOf(Error);
      expect((err as Error).message).not.toContain('dosya değişti');
    });
  });

  it('onaysız uygulama yok: id tek kullanımlık', async () => {
    clearPending();
    const p = proposePatch('a.ts', 'new', 'old');
    // Tarayıcıda Rust yok -> hata vermeli, ama pending durmalı mı?
    // applyPendingPatch önce takePending yapar; Rust hatası olsa da id tükenir.
    await expect(applyPendingPatch('/tmp', p.id)).rejects.toThrow();
    await expect(applyPendingPatch('/tmp', p.id)).rejects.toThrow(/bekleyen yama bulunamadı/);
  });

  it('tam okuyucu hata verirse kısmi okumaya düşüp yama üretmez', async () => {
    clearPending();
    let partialReadCalled = false;
    setToolRuntime({
      readFileFull: async () => {
        throw new Error('dosya çok büyük (1MB+)');
      },
      readFile: async () => {
        partialReadCalled = true;
        return { content: 'ilk 1000 satır', truncated: true };
      },
    } as unknown as Parameters<typeof setToolRuntime>[0]);
    try {
      await expect(
        toolEditFile('/tmp', {
          id: 'e-big',
          name: 'edit_file',
          args: { path: 'big.ts', search: 'ilk', replace: 'yeni' },
        }),
      ).rejects.toThrow(/dosya okunamadı veya yok/);
      expect(partialReadCalled).toBe(false);
    } finally {
      setToolRuntime(null);
    }
  });

  it('toolEditFile aranılan bloğu benzersiz bulup değiştirir', async () => {
    clearPending();
    const oldCode = 'function hello() {\n  return 1;\n}\n';
    const preview = await toolEditFile(
      '/tmp',
      {
        id: 'e1',
        name: 'edit_file',
        args: { path: 'test.ts', search: 'return 1;', replace: 'return 2;' },
      },
      async () => oldCode,
    );
    expect(preview).toContain('-   return 1;');
    expect(preview).toContain('+   return 2;');
  });

  it('toolEditFile bulunamayan veya çoklu eşleşen blokta hata verir', async () => {
    clearPending();
    const code = 'const a = 1;\nconst a = 1;\n';
    // Bulunamayan
    await expect(
      toolEditFile(
        '/tmp',
        { id: 'e2', name: 'edit_file', args: { path: 'test.ts', search: 'yok', replace: 'var' } },
        async () => code,
      ),
    ).rejects.toThrow(/bulunamadı/);

    // Birden fazla eşleşen
    await expect(
      toolEditFile(
        '/tmp',
        {
          id: 'e3',
          name: 'edit_file',
          args: { path: 'test.ts', search: 'const a = 1;', replace: 'const b = 2;' },
        },
        async () => code,
      ),
    ).rejects.toThrow(/birden fazla kez/);
  });

  it('1000+ satırlık büyük dosyalarda kesilme olmadan düzenleme yapar', async () => {
    clearPending();
    const lines = Array.from({ length: 1200 }, (_, i) => `const x_${i} = ${i};`);
    lines[1050] = 'const TARGET = "old";';
    const bigCode = lines.join('\n');

    const preview = await toolEditFile(
      '/tmp',
      {
        id: 'e4',
        name: 'edit_file',
        args: {
          path: 'big.ts',
          search: 'const TARGET = "old";',
          replace: 'const TARGET = "new";',
        },
      },
      async () => bigCode,
    );

    expect(preview).toContain('- const TARGET = "old";');
    expect(preview).toContain('+ const TARGET = "new";');
  });

  describe('applySearchReplace esnek eşleştirme kademeleri', () => {
    it('CRLF vs LF satır sonu farklarını tolere eder', () => {
      const crlfCode = 'line1\r\nline2\r\nline3\r\n';
      const searchLf = 'line2';
      const replaceLf = 'line2_edited';

      const res = applySearchReplace(crlfCode, searchLf, replaceLf, 'crlf.ts');
      expect(res).toBe('line1\r\nline2_edited\r\nline3\r\n');
    });

    it('satır sonundaki gereksiz boşlukları (trailing whitespace) tolere eder', () => {
      const codeWithTrailing = 'const a = 1;   \nconst b = 2;\n';
      const searchClean = 'const a = 1;\nconst b = 2;';
      const replace = 'const a = 10;\nconst b = 20;';

      const res = applySearchReplace(codeWithTrailing, searchClean, replace, 'trail.ts');
      expect(res).toContain('const a = 10;');
      expect(res).toContain('const b = 20;');
    });

    it('farklı girintileri (indentation) tolere eder ve hedef dosyanın girintisine uyarlar', () => {
      const indentedCode = '    function greet() {\n        console.log("hi");\n    }\n';
      const search2Spaces = '  function greet() {\n    console.log("hi");\n  }';
      const replace2Spaces = '  function greet() {\n    console.log("hello world");\n  }';

      const res = applySearchReplace(indentedCode, search2Spaces, replace2Spaces, 'indent.ts');
      expect(res).toContain('    function greet() {');
      expect(res).toContain('console.log("hello world");');
      expect(res).toContain('    }');
    });

    it('replacement içindeki `$` desenleri yorumlanmaz (1. kademe)', () => {
      const res = applySearchReplace('old', 'old', 'const pid = $$', 'f.sh');
      expect(res).toBe('const pid = $$');
      // `$&`, `$1`, `$'` desenleri birebir korunur (replace sözdizimi yok sayılır).
      const tricky = "a=$& b=$1 c=$'";
      expect(applySearchReplace('x', 'x', tricky, 't.ts')).toBe(tricky);
    });

    it('replacement içindeki `$` desenleri yorumlanmaz (2. kademe CRLF)', () => {
      const crlf = 'a\r\nb\r\nc';
      const replace = 'x=$$\n$&';
      const res = applySearchReplace(crlf, 'a\nb', replace, 'crlf.ts');
      expect(res).toBe('x=$$\r\n$&\r\nc');
    });
  });
});

describe('edit_file yeni yetenekler', () => {
  it('replace_all tüm eşleşmeleri değiştirir', async () => {
    clearPending();
    const preview = await toolEditFile(
      '/tmp',
      {
        id: 'e10',
        name: 'edit_file',
        args: { path: 'a.ts', search: 'foo', replace: 'bar', replace_all: true },
      },
      async () => 'foo\nfoo\n',
    );
    expect(preview).toContain('- foo');
  });

  it('append modu boş dosyaya içerik ekler', async () => {
    clearPending();
    const preview = await toolEditFile(
      '/tmp',
      {
        id: 'e11',
        name: 'edit_file',
        args: { path: 'empty.ts', mode: 'append', replace: 'hello\n' },
      },
      async () => '',
    );
    expect(preview).toContain('+ hello');
  });

  it('replace_lines satır aralığını değiştirir', async () => {
    clearPending();
    const preview = await toolEditFile(
      '/tmp',
      {
        id: 'e12',
        name: 'edit_file',
        args: { path: 'a.ts', mode: 'replace_lines', start_line: 2, end_line: 2, replace: 'B' },
      },
      async () => 'A\nold\nC\n',
    );
    expect(preview).toContain('- old');
    expect(preview).toContain('+ B');
  });

  it('çoklu edits atomik uygulanır; biri hata verirse hiçbiri önerilmez', async () => {
    clearPending();
    const out = await toolEditFile(
      '/tmp',
      {
        id: 'e13',
        name: 'edit_file',
        args: {
          path: 'a.ts',
          edits: [
            { search: 'A', replace: 'A1' },
            { search: 'C', replace: 'C1' },
          ],
        },
      },
      async () => 'A\nB\nC\n',
    );
    expect(out).toContain('+ A1');
    await expect(
      toolEditFile(
        '/tmp',
        {
          id: 'e14',
          name: 'edit_file',
          args: {
            path: 'a.ts',
            edits: [
              { search: 'A', replace: 'X' },
              { search: 'yok', replace: 'Y' },
            ],
          },
        },
        async () => 'A\nB\nC\n',
      ),
    ).rejects.toThrow(/#2/);
  });

  it('base_hash uyuşmazsa düzenlemeyi reddeder', async () => {
    clearPending();
    await expect(
      toolEditFile(
        '/tmp',
        {
          id: 'e15',
          name: 'edit_file',
          args: { path: 'a.ts', search: 'A', replace: 'B', base_hash: '00000000' },
        },
        async () => 'A\n',
      ),
    ).rejects.toThrow(/değişti/);
  });
});
