import { describe, expect, it } from 'vitest';
import {
  compactTarget,
  compactToolTarget,
  detectOutputKind,
  formatBytes,
  normalizeOutput,
  outputStats,
  previewLines,
  prettyJson,
  splitExecOutput,
  stripAnsi,
} from './toolOutputDisplay';

describe('stripAnsi', () => {
  it('renk kodlarını temizler', () => {
    expect(stripAnsi('\u001b[31mkırmızı\u001b[0m metin')).toBe('kırmızı metin');
  });

  it('OSC hyperlink dizilerini temizler', () => {
    expect(stripAnsi('\u001b]8;;https://x.dev\u0007bağlantı\u001b]8;;\u0007')).toBe('bağlantı');
  });

  it('düz metni değiştirmez', () => {
    expect(stripAnsi('düz metin')).toBe('düz metin');
  });
});

describe('normalizeOutput', () => {
  it('CRLF ve CR satır sonlarını LF yapar', () => {
    expect(normalizeOutput('a\r\nb\rc')).toBe('a\nb\nc');
  });

  it('satır sonu boşluklarını ve sondaki newline fazlasını atar', () => {
    expect(normalizeOutput('a  \nb\t\n\n')).toBe('a\nb');
  });

  it('satır içi girintiyi korur', () => {
    expect(normalizeOutput('  const x = 1;')).toBe('  const x = 1;');
  });

  it('NUL karakterini temizler', () => {
    expect(normalizeOutput('a\u0000b')).toBe('ab');
  });
});

describe('splitExecOutput', () => {
  it('exit ve stderr işaretlerini ayıklar', () => {
    expect(splitExecOutput('[exit 0]\nmerhaba\n\n[stderr]\nuarı\n')).toEqual({
      exitCode: 0,
      stdout: 'merhaba',
      stderr: 'uarı',
    });
  });

  it('stderr yoksa boş döndürür', () => {
    expect(splitExecOutput('[exit 2]\nhata')).toEqual({
      exitCode: 2,
      stdout: 'hata',
      stderr: '',
    });
  });

  it('exec işareti yoksa tüm metni stdout kabul eder', () => {
    expect(splitExecOutput('dosya içeriği')).toEqual({
      exitCode: null,
      stdout: 'dosya içeriği',
      stderr: '',
    });
  });

  it('stdout boşken exit kodunu korur', () => {
    expect(splitExecOutput('[exit 0]\n')).toEqual({ exitCode: 0, stdout: '', stderr: '' });
  });
});

describe('outputStats', () => {
  it('satır ve bayt sayar', () => {
    expect(outputStats('a\nb\n')).toEqual({ lines: 2, bytes: 4 });
  });

  it('boş çıktıda sıfır döndürür', () => {
    expect(outputStats('')).toEqual({ lines: 0, bytes: 0 });
  });

  it('Türkçe karakterleri bayt olarak sayar', () => {
    expect(outputStats('çğ').bytes).toBe(4);
  });
});

describe('formatBytes', () => {
  it('birimleri kısaltır', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(820)).toBe('820 B');
    expect(formatBytes(12 * 1024)).toBe('12 KB');
    expect(formatBytes(2.5 * 1024 * 1024)).toBe('2.5 MB');
  });
});

describe('previewLines', () => {
  it('sınırın altındaki çıktıyı bütün olarak döndürür', () => {
    expect(previewLines('a\nb', 5)).toEqual({ lines: ['a', 'b'], hidden: 0 });
  });

  it('fazla satırları gizler ve sayısını bildirir', () => {
    expect(previewLines('1\n2\n3\n4', 2)).toEqual({ lines: ['1', '2'], hidden: 2 });
  });

  it('boş çıktıda boş dizi döndürür', () => {
    expect(previewLines('', 10)).toEqual({ lines: [], hidden: 0 });
  });
});

describe('detectOutputKind', () => {
  it('JSON nesnesini tanır', () => {
    expect(detectOutputKind('{"ok":true}')).toBe('json');
  });

  it('JSON dizisini tanır', () => {
    expect(detectOutputKind('[1,2,3]')).toBe('json');
  });

  it('geçersiz JSON metnini text sayar', () => {
    expect(detectOutputKind('{bozuk')).toBe('text');
  });

  it('diff çıktısını tanır', () => {
    expect(detectOutputKind('--- a/x\n+++ b/x\n@@ -1 +1 @@\n-a\n+b')).toBe('diff');
  });

  it('düz metni text sayar', () => {
    expect(detectOutputKind('merhaba')).toBe('text');
  });
});

describe('prettyJson', () => {
  it('JSON çıktısını girintiler', () => {
    expect(prettyJson('{"a":1}')).toBe('{\n  "a": 1\n}');
  });

  it('geçersiz JSON metnini aynen döndürür', () => {
    expect(prettyJson('{bozuk')).toBe('{bozuk');
  });
});

describe('compactToolTarget', () => {
  it('dosya araçlarında yolu kısaltır', () => {
    expect(compactToolTarget('read_file', 'src/components/agent/ToolStream.tsx')).toBe(
      '…/agent/ToolStream.tsx',
    );
  });

  it('exec komutunu yol gibi kısaltmaz', () => {
    expect(compactToolTarget('exec', 'git diff src/components')).toBe('git diff src/components');
  });

  it('grep hedefinde yalnız yolu kısaltır', () => {
    expect(compactToolTarget('grep', 'useT · src/components/agent/ToolStream.tsx')).toBe(
      'useT · …/agent/ToolStream.tsx',
    );
  });

  it('uzun düz metni tek satıra indirip kırpar', () => {
    const out = compactToolTarget('subagent', 'a\nb'.padEnd(120, 'x'));
    expect(out.endsWith('…')).toBe(true);
    expect(out.includes('\n')).toBe(false);
  });

  it('boş hedefte boş döndürür', () => {
    expect(compactToolTarget('read_file', '')).toBe('');
  });
});

describe('compactTarget', () => {
  it('uzun yolu son iki parçaya indirger', () => {
    expect(compactTarget('src/components/agent/ToolStream.tsx')).toBe('…/agent/ToolStream.tsx');
  });

  it('kısa yolu olduğu gibi bırakır', () => {
    expect(compactTarget('src/App.tsx')).toBe('src/App.tsx');
  });

  it('grep hedefindeki yolu kompaktlaştırır', () => {
    expect(compactTarget('useT · src/components/agent/ToolStream.tsx')).toBe(
      'useT · …/agent/ToolStream.tsx',
    );
  });

  it('Windows ayraçlarını normalize eder', () => {
    expect(compactTarget('C:\\proje\\src\\a\\b.ts')).toBe('…/a/b.ts');
  });

  it('boş hedefte boş döndürür', () => {
    expect(compactTarget('')).toBe('');
  });
});
