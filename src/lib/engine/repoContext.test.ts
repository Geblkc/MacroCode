import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => invokeMock(...(args as [string])),
}));

import {
  buildMapText,
  buildRepoContext,
  clearRepoContextCache,
  composeProjectBlock,
  readFilesBatch,
  REPO_CONTEXT_STALE_MS,
  type TreeEntry,
} from './repoContext';
import { budgetHeads, headsBudgetFor } from './fileHeads';

describe('Faz 9 — repo bağlamı (harita + anahtar dosyalar + hafıza)', () => {
  it('harita dosyaları öncelik sırasına göre listeler', () => {
    const { text, fileCount } = buildMapText(
      ['src/app.ts', 'README.md', 'package.json', 'src-tauri/src/main.rs', 'docs/x.md'],
      4000,
    );
    expect(fileCount).toBe(5);
    const lines = text.split('\n');
    expect(lines[0]).toBe('- package.json');
    expect(lines[1]).toBe('- README.md');
    // src/ src-tauri/src/ önce gelir, .md en sonda
    expect(text.indexOf('- src/app.ts')).toBeLessThan(text.indexOf('- docs/x.md'));
  });

  it('harita karakter sınırında kırpılır ve "+N dosya daha" yazar', () => {
    const paths = Array.from({ length: 50 }, (_, i) => `src/dosya-${i}.ts`);
    const { text, truncated, fileCount } = buildMapText(paths, 120);
    expect(truncated).toBe(true);
    expect(fileCount).toBe(50);
    expect(text).toContain('+');
    expect(text.length).toBeLessThan(200);
  });

  it('ignore edilen dosyalar haritaya girmez', () => {
    const { text } = buildMapText(['src/a.ts', 'node_modules/x.js', 'dist/out.js', '.env'], 4000);
    expect(text).toContain('- src/a.ts');
    expect(text).not.toContain('node_modules');
    expect(text).not.toContain('dist/out.js');
    expect(text).not.toContain('.env');
  });

  it('proje bloğu harita + anahtar dosya + notları birleştirir', () => {
    const block = composeProjectBlock({
      map: '- package.json\n- src/a.ts',
      mapTruncated: false,
      fileCount: 2,
      keyFiles: [{ path: 'AGENTS.md', content: 'Kurallar: önce test yaz.' }],
      memory: '- [1] api anahtarı ana depoda',
    });
    expect(block).toContain('[proje]');
    expect(block).toContain('- package.json');
    expect(block).toContain('[proje:AGENTS.md]');
    expect(block).toContain('Kurallar: önce test yaz.');
    expect(block).toContain('[notlar]');
    expect(block).toContain('api anahtarı ana depoda');
  });

  it('boş parçalarda blok üretilmez', () => {
    const block = composeProjectBlock({
      map: '',
      mapTruncated: false,
      fileCount: 0,
      keyFiles: [],
      memory: '   ',
    });
    expect(block).toBe('');
  });

  it('TreeEntry tipi beklenen alanları taşır', () => {
    const e: TreeEntry = { path: 'src/a.ts', size: 12 };
    expect(e.path).toBe('src/a.ts');
  });
});

describe('Faz C — haritada dosya başı özetleri', () => {
  it('özet verilirse satıra eklenir, yol korunur', () => {
    const heads = new Map([['src/a.ts', 'foo, bar']]);
    const { text } = buildMapText(['src/a.ts', 'src/b.ts'], 4000, heads);
    expect(text).toContain('- src/a.ts · foo, bar');
    // Özeti olmayan dosya eski biçimde kalır.
    expect(text).toContain('- src/b.ts');
  });

  it('özetler harita bütçesini aşarsa liste kırpılır (sessiz taşma yok)', () => {
    const heads = new Map([['src/a.ts', 'x'.repeat(80)]]);
    const { text, truncated } = buildMapText(['src/a.ts', 'src/b.ts'], 60, heads);
    expect(truncated).toBe(true);
    expect(text.length).toBeLessThanOrEqual(90);
  });

  it('özet verilmezse davranış eskisiyle aynı', () => {
    const a = buildMapText(['package.json', 'src/a.ts'], 4000);
    const b = buildMapText(['package.json', 'src/a.ts'], 4000, undefined);
    expect(a.text).toBe(b.text);
  });

  it('uçtan uca: özetler + yol listesi toplamı bütçeyi aşmaz', () => {
    // 60 dosya, her biri ~40 karakterlik özet adayı; bütçe 800 karakter.
    const paths = Array.from({ length: 60 }, (_, i) => `src/lib/dosya-${i}.ts`);
    const maxChars = 800;
    const entries = paths.map((p) => ({ path: p, summary: `sym${p.length}, diger, ucuncu` }));
    // Özet bütçesi harita bütçesinin yarısını geçemez.
    const { heads, usedChars } = budgetHeads(entries, headsBudgetFor(maxChars));
    expect(usedChars).toBeLessThanOrEqual(headsBudgetFor(maxChars));
    const { text } = buildMapText(paths, maxChars, heads);
    // Yol listesi bütçeye göre kırpılır; "… +N dosya daha" satırı en fazla bir kez.
    const body = text.split('\n').filter((l) => l.startsWith('- '));
    expect(body.filter((l) => l.includes('dosya daha')).length).toBeLessThanOrEqual(1);
    const bodyChars = body.filter((l) => !l.includes('dosya daha')).join('\n').length;
    expect(bodyChars).toBeLessThanOrEqual(maxChars);
  });

  it('özet bütçesi dolsa da tüm dosya yolları haritada görünür', () => {
    const paths = ['src/a.ts', 'src/b.ts', 'src/c.ts'];
    // Sıfır özet bütçesi → hiçbir özet eklenmez, yollar korunur.
    const { heads } = budgetHeads(
      paths.map((p) => ({ path: p, summary: 'x'.repeat(50) })),
      10,
    );
    const { text, fileCount } = buildMapText(paths, 4000, heads);
    expect(heads.size).toBe(0);
    expect(fileCount).toBe(3);
    for (const p of paths) expect(text).toContain(`- ${p}`);
  });
});

describe('Faz 1 — batch okuma IPC', () => {
  beforeEach(() => {
    invokeMock.mockReset();
    vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('birden çok dosyayı tek invoke ile ister', async () => {
    invokeMock.mockResolvedValue([
      { path: 'AGENTS.md', page: { content: 'kurallar', truncated: false } },
      { path: 'README.md', error: 'bulunamadı', page: null },
    ]);
    const files = [
      { path: 'AGENTS.md', limit: 150 },
      { path: 'README.md', limit: 80 },
    ];
    const out = await readFilesBatch('/tmp', files);
    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(invokeMock).toHaveBeenCalledWith('read_files_batch', { root: '/tmp', files });
    expect(out[0].page?.content).toBe('kurallar');
    expect(out[1].error).toBe('bulunamadı');
  });

  it('boş liste için IPC yapmaz', async () => {
    await expect(readFilesBatch('/tmp', [])).resolves.toEqual([]);
    expect(invokeMock).not.toHaveBeenCalled();
  });
});

describe('Faz 7 (P0-A) — repo bağlamı önbelleği (stale-while-revalidate)', () => {
  const tree: TreeEntry[] = [
    { path: 'package.json', size: 100, mtime: 1 },
    { path: 'src/a.ts', size: 40, mtime: 1 },
  ];

  let listCalls = 0;

  beforeEach(() => {
    clearRepoContextCache();
    listCalls = 0;
    invokeMock.mockReset();
    vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'list_tree') {
        listCalls += 1;
        return tree;
      }
      if (cmd === 'read_files_batch') return [];
      if (cmd === 'memory_read') return '';
      return null;
    });
  });

  afterEach(() => {
    clearRepoContextCache();
    vi.unstubAllGlobals();
  });

  it('ikinci çağrı list_tree IPC beklemeden aynı değeri döner', async () => {
    const first = await buildRepoContext('/ws', { model: 'm', maxChars: 2000 });
    expect(listCalls).toBe(1);
    const second = await buildRepoContext('/ws', { model: 'm', maxChars: 2000 });
    expect(second.text).toBe(first.text);
    // Taze kayıt: hiçbir IPC yapılmadı (liste çağrısı artmadı).
    expect(listCalls).toBe(1);
  });

  it('bayat kayıtta eski değer hemen döner, tazeleme arka planda bir kez koşar', async () => {
    const now = Date.now();
    const spy = vi.spyOn(Date, 'now').mockReturnValue(now);
    try {
      await buildRepoContext('/ws', { model: 'm', maxChars: 2000 });
      expect(listCalls).toBe(1);
      // Yaşı eşiğin üstüne çıkar (saat ileri alınır).
      spy.mockReturnValue(now + REPO_CONTEXT_STALE_MS + 1000);
      const stale = await buildRepoContext('/ws', { model: 'm', maxChars: 2000 });
      expect(stale.text).toContain('package.json');
      // Arka plan tazelemesi başlatıldı, ama çağrı onu beklemedi.
      await vi.waitFor(() => expect(listCalls).toBe(2));
    } finally {
      spy.mockRestore();
    }
  });

  it('farklı harita bütçesi ayrı önbellek girdisidir', async () => {
    const a = await buildRepoContext('/ws', { model: 'm', maxChars: 2000 });
    // 16 karakter: ikinci satır bütçeye sığmaz → harita kırpılır.
    const b = await buildRepoContext('/ws', { model: 'm', maxChars: 16 });
    // Aynı kök, farklı bütçe → anahtar farklı, önbellek karışmaz.
    expect(listCalls).toBe(2);
    expect(b.fileCount).toBe(a.fileCount);
    // Küçük bütçede dosya listesi kırpılır (geniş bütçede dosyalar görünür).
    expect(a.text).toContain('- src/a.ts');
    expect(b.text).not.toContain('- src/a.ts');
  });
});
