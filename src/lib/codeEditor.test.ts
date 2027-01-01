import { describe, expect, it } from 'vitest';
import {
  childPath,
  errorText,
  filterTreeEntries,
  insertAtSelection,
  languageOfPath,
  lineColAt,
  sortDirEntries,
} from './codeEditor';

describe('codeEditor — dil eşleme', () => {
  it('bilinen uzantıları highlight diline çevirir', () => {
    expect(languageOfPath('src/App.tsx')).toBe('tsx');
    expect(languageOfPath('README.md')).toBe('text');
    expect(languageOfPath('script.mjs')).toBe('js');
    expect(languageOfPath('config.YAML')).toBe('yaml');
  });

  it('uzantısız ve bilinmeyen dosyalar düz metindir', () => {
    expect(languageOfPath('Makefile')).toBe('text');
    expect(languageOfPath('foo.unknownext')).toBe('text');
    expect(languageOfPath('a.')).toBe('text');
  });
});

describe('codeEditor — dosya ağacı', () => {
  it('yolu birleştirir ve kök boşluğunu temizler', () => {
    expect(childPath('', 'src')).toBe('src');
    expect(childPath('src', 'App.tsx')).toBe('src/App.tsx');
    expect(childPath('src/', '/App.tsx')).toBe('src/App.tsx');
  });

  it('dizinleri üstte, adları doğal sırayla dizer', () => {
    const sorted = sortDirEntries([
      { name: 'b.ts', is_dir: false },
      { name: 'a10.ts', is_dir: false },
      { name: 'src', is_dir: true },
      { name: 'a2.ts', is_dir: false },
      { name: 'assets', is_dir: true },
    ]);
    expect(sorted.map((e) => e.name)).toEqual(['assets', 'src', 'a2.ts', 'a10.ts', 'b.ts']);
  });

  it('bloklu dizin ve gizli dosyaları filtreler', () => {
    const filtered = filterTreeEntries([
      { name: 'src', is_dir: true },
      { name: '.git', is_dir: true },
      { name: 'main.ts', is_dir: false },
      { name: '.env', is_dir: false },
      { name: 'keys.json', is_dir: false },
    ]);
    expect(filtered.map((e) => e.name)).toEqual(['src', 'main.ts']);
  });
});

describe('codeEditor — imleç ve düzenleme', () => {
  it('satır/sütun hesabı 1-tabanlıdır', () => {
    const text = 'abc\ndef\n';
    expect(lineColAt(text, 0)).toEqual({ line: 1, column: 1 });
    expect(lineColAt(text, 3)).toEqual({ line: 1, column: 4 });
    expect(lineColAt(text, 4)).toEqual({ line: 2, column: 1 });
    expect(lineColAt(text, 8)).toEqual({ line: 3, column: 1 });
  });

  it('seçim aralığına metin ekler ve imleci taşır', () => {
    expect(insertAtSelection('const x = 1;', 6, 7, '  ')).toEqual({
      text: 'const    = 1;',
      caret: 8,
    });
    const appended = insertAtSelection('ab', 2, 2, 'cd');
    expect(appended).toEqual({ text: 'abcd', caret: 4 });
  });

  it('hata değerini metne çevirir', () => {
    expect(errorText('boom')).toBe('boom');
    expect(errorText(new Error('bad'))).toBe('bad');
  });
});
