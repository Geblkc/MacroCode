/**
 * Kod editörü saf yardımcıları — dosya ağacı sıralama, dil eşleme, imleç
 * konumu ve sekme girintisi. React/Tauri bağımlılığı yoktur (test edilebilir).
 */
import type { DirEntry } from './runtime/types';
import { isBlockedDir, isBlockedFile } from './engine/policy';

/** Uzantı → `highlight()` dil adı. Tanınmayan uzantılar düz metindir. */
const LANG_BY_EXT: Record<string, string> = {
  ts: 'ts',
  tsx: 'tsx',
  mts: 'ts',
  cts: 'ts',
  js: 'js',
  jsx: 'jsx',
  mjs: 'js',
  cjs: 'js',
  py: 'python',
  rs: 'rust',
  go: 'go',
  json: 'json',
  jsonc: 'jsonc',
  sh: 'bash',
  bash: 'bash',
  zsh: 'bash',
  sql: 'sql',
  html: 'html',
  htm: 'html',
  xml: 'xml',
  svg: 'svg',
  vue: 'vue',
  css: 'css',
  scss: 'scss',
  less: 'less',
  yml: 'yaml',
  yaml: 'yaml',
  md: 'text',
  markdown: 'text',
  toml: 'text',
  ini: 'text',
  conf: 'text',
  txt: 'text',
  diff: 'diff',
  patch: 'patch',
};

/** Dosya yoluna göre sözdizimi dili (bilinmiyorsa `text`). */
export function languageOfPath(path: string): string {
  const name = path.split('/').pop() ?? path;
  const dot = name.lastIndexOf('.');
  if (dot < 0 || dot === name.length - 1) return 'text';
  const ext = name.slice(dot + 1).toLowerCase();
  return LANG_BY_EXT[ext] ?? 'text';
}

/** Göreli ebeveyn + ad birleştirici (kök için boş dize). */
export function childPath(dirPath: string, name: string): string {
  const dir = dirPath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  const clean = name.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  return dir ? `${dir}/${clean}` : clean;
}

/** Dizinleri üstte, adları büyük/küçük harf duyarsız sırala (saf kopya). */
export function sortDirEntries(entries: readonly DirEntry[]): DirEntry[] {
  return [...entries].sort((a, b) => {
    if (a.is_dir !== b.is_dir) return a.is_dir ? -1 : 1;
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });
  });
}

/** Gizli/veri/bloklu girdileri ağaçtan çıkar (backend jail'iyle aynı kural). */
export function filterTreeEntries(entries: readonly DirEntry[]): DirEntry[] {
  return entries.filter((e) => {
    if (e.is_dir) return !isBlockedDir(e.name);
    return !isBlockedFile(e.name);
  });
}

/** 1-tabanlı satır/sütun konumu (metin alanı seçim başlangıcı için). */
export function lineColAt(text: string, offset: number): { line: number; column: number } {
  const pos = Math.max(0, Math.min(offset, text.length));
  let line = 1;
  let lastBreak = -1;
  for (let i = 0; i < pos; i += 1) {
    if (text.charCodeAt(i) === 10) {
      line += 1;
      lastBreak = i;
    }
  }
  return { line, column: pos - lastBreak };
}

/** Seçim aralığına metin ekler; yeni seçim konumunu döndürür. */
export function insertAtSelection(
  text: string,
  start: number,
  end: number,
  insert: string,
): { text: string; caret: number } {
  const s = Math.max(0, Math.min(start, text.length));
  const e = Math.max(s, Math.min(end, text.length));
  const next = text.slice(0, s) + insert + text.slice(e);
  return { text: next, caret: s + insert.length };
}

/** Hata değerini kullanıcıya gösterilecek metne çevirir (Tauri string atar). */
export function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}
