import { describe, expect, it } from 'vitest';
import {
  HEAD_MAX_CHARS,
  budgetHeads,
  extractHeadSummary,
  formatHeadLine,
  headReadLimit,
  headsBudgetFor,
  isHeadWorthy,
  selectHeadCandidates,
} from './fileHeads';

describe('Faz C — dosya başı özetleri', () => {
  it('TS dosyasında dışa aktarılan sembolleri çıkarır', () => {
    const src = `
/**
 * Token bütçesi.
 */
import { x } from './x';
export const A = 1;
export function b() {}
export interface C { y: number }
export default class D {}
const notExported = 1;
`;
    const s = extractHeadSummary('src/tokens.ts', src);
    expect(s).toContain('A');
    expect(s).toContain('b');
    expect(s).toContain('C');
    expect(s).toContain('D');
    expect(s).not.toContain('notExported');
  });

  it('4’ten fazla sembol "+N" ile kısaltılır ve satır sınırı aşılmaz', () => {
    const src = [
      'export const a = 1;',
      'export const b = 2;',
      'export const c = 3;',
      'export const d = 4;',
      'export const e = 5;',
      'export const f = 6;',
    ].join('\n');
    const s = extractHeadSummary('a.ts', src);
    expect(s).toContain('+2');
    expect(s.length).toBeLessThanOrEqual(HEAD_MAX_CHARS);
  });

  it('export { a, b as c } listesini ayrıştırır', () => {
    const s = extractHeadSummary('a.ts', 'export { a, b as c, d };\n');
    expect(s).toBe('a, b, d');
  });

  it('Rust pub sembollerini çıkarır (attribute satırları atlanır)', () => {
    const src = `
//! Modül açıklaması burada.
#[derive(Debug)]
pub struct TreeEntry { pub path: String }
#[tauri::command]
pub async fn list_tree(root: String) -> Result<(), String> { Ok(()) }
fn private_fn() {}
`;
    const s = extractHeadSummary('src-tauri/src/fs.rs', src);
    expect(s).toContain('TreeEntry');
    expect(s).toContain('list_tree');
    expect(s).not.toContain('private_fn');
  });

  it('Python ve Go tanımlarını çıkarır', () => {
    expect(extractHeadSummary('a.py', 'class Foo:\n  pass\ndef bar():\n  pass\n')).toContain('Foo');
    expect(extractHeadSummary('a.py', 'class Foo:\n  pass\ndef bar():\n  pass\n')).toContain('bar');
    expect(extractHeadSummary('a.go', 'func Run() {}\ntype Cfg struct{}\n')).toContain('Run');
  });

  it('Markdown dosyasında ilk başlığı kullanır', () => {
    expect(extractHeadSummary('README.md', '# MacroCode\n\nUzun metin…')).toBe('MacroCode');
  });

  it('sembol yoksa baştaki açıklama yorumunu kullanır', () => {
    const s = extractHeadSummary('script.sh', '#!/bin/bash\n# Yedekleri temizler\nls');
    // Shebang sembol değil; açıklama satırı özet olur.
    expect(s.toLowerCase()).toContain('yedek');
  });

  it('sembol de açıklama da yoksa ilk anlamlı satıra düşer', () => {
    const s = extractHeadSummary('a.ts', '\n\nconst x = computeSomething();\n');
    expect(s).toContain('computeSomething');
  });

  it('boş içerik boş özet verir', () => {
    expect(extractHeadSummary('a.ts', '')).toBe('');
    expect(extractHeadSummary('a.ts', '   \n\n')).toBe('');
  });

  it('JSON anahtarlarını çıkarır', () => {
    const s = extractHeadSummary('package.json', '{\n  "name": "x",\n  "version": "1"\n}');
    expect(s).toContain('name');
  });

  it('özet gerektirmeyen dosyalar seçilmez', () => {
    expect(isHeadWorthy('src/a.ts')).toBe(true);
    expect(isHeadWorthy('src/types.d.ts')).toBe(false);
    expect(isHeadWorthy('package-lock.json')).toBe(false);
    expect(isHeadWorthy('public/logo.svg')).toBe(false);
    expect(isHeadWorthy('node_modules/x/index.js')).toBe(false);
    expect(isHeadWorthy('a.min.js')).toBe(false);
  });

  it('aday seçimi sırayı korur ve limit uygular', () => {
    const paths = ['package.json', 'README.md', 'src/a.ts', 'src/b.ts', 'logo.svg'];
    expect(selectHeadCandidates(paths, 3)).toEqual(['package.json', 'README.md', 'src/a.ts']);
    // Tekrarlar elenir.
    expect(selectHeadCandidates(['a.ts', 'a.ts'], 5)).toEqual(['a.ts']);
  });

  it('bütçe dolunca kalan özetler atlanır, sıra korunur', () => {
    const entries = [
      { path: 'a.ts', summary: 'x'.repeat(40) },
      { path: 'b.ts', summary: 'y'.repeat(40) },
      { path: 'c.ts', summary: 'z'.repeat(40) },
    ];
    const { heads, usedChars, skipped } = budgetHeads(entries, 50);
    expect(heads.get('a.ts')).toBeDefined();
    expect(heads.has('b.ts')).toBe(false);
    expect(skipped).toBe(2);
    expect(usedChars).toBeLessThanOrEqual(50);
  });

  it('bütçe hesapları negatif/sıfır girdide güvenli', () => {
    expect(headsBudgetFor(1000)).toBe(500);
    expect(headsBudgetFor(0)).toBe(0);
    expect(headsBudgetFor(-10)).toBe(0);
    expect(budgetHeads([], 100).usedChars).toBe(0);
  });

  it('harita satırı biçimi', () => {
    expect(formatHeadLine('a.ts', 'foo, bar')).toBe('- a.ts · foo, bar');
    expect(formatHeadLine('a.ts', '')).toBe('- a.ts');
  });

  it('IPC satır limiti sabit ve makul', () => {
    expect(headReadLimit()).toBe(60);
  });
});
