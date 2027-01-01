/**
 * Faz C — FS araçları (ToolRuntime üzerinden: masaüstünde Tauri, CLI'da Node).
 */
import { strArg } from '../toolspec';
import type { ToolCall } from '../types';
import { decideTool } from '../policy';
import { t } from '../../i18n/core';
import { getToolRuntime } from '../../runtime';
import type { DirEntry, ReadFileResult } from '../../runtime/types';
import { contentHash } from './patch';

export type { DirEntry, ReadFileResult };

export async function toolListDir(root: string, call: ToolCall): Promise<string> {
  const d = decideTool('list_dir', call.args, 'manual');
  if (!d.allowed) throw new Error(d.reason ?? t('tool.forbiddenPath'));
  const path = strArg(call.args, 'path', '');
  const entries = await getToolRuntime().listDir(root, path);
  if (entries.length === 0) return t('tool.emptyDir');
  return entries.map((e) => `${e.is_dir ? 'dir  ' : 'file '} ${e.name}`).join('\n');
}

/**
 * Backend'in yapılandırılmış sayfa bilgisini modele tek bir İngilizce marker
 * olarak aktarır. Ham içerik ayrıca kırpılmaz; ortak output policy bunu
 * daha sonra artifact'a dönüştürür.
 *
 * `line_numbers` verildiğinde her satırın başına 1-tabanlı dosya satır numarası
 * eklenir (model grep/LSP sonuçlarındaki satır numaralarıyla eşleştirebilsin).
 * `total_lines` her zaman kısa bir meta satırıyla bildirilir.
 */
function formatReadFileResult(
  path: string,
  limit: number,
  out: ReadFileResult,
  opts: { lineNumbers?: boolean; offset?: number; column?: number | null } = {},
): string {
  const startOffset = Math.max(1, opts.offset ?? 1);
  let body = out.content;
  let shownLines: string[] | null = null;
  if (opts.lineNumbers && body.length > 0) {
    const lines = body.split('\n');
    shownLines = lines.map((l, i) => `${String(startOffset + i).padStart(6, ' ')}→ ${l}`);
    body = shownLines.join('\n');
  }
  const endLine =
    out.total_lines !== undefined && out.total_lines !== null
      ? Math.max(startOffset, startOffset + (body.length > 0 ? body.split('\n').length - 1 : 0))
      : undefined;
  const isWholeFile =
    !out.truncated &&
    !out.artifact &&
    startOffset === 1 &&
    (opts.column === undefined || opts.column === null || opts.column === 1) &&
    body.length > 0 &&
    out.total_lines !== undefined &&
    out.total_lines !== null;
  const version = isWholeFile ? `; version=${contentHash(out.content.replace(/\r\n/g, '\n'))}` : '';
  const meta = `[read_file: total_lines=${out.total_lines ?? '?'}${endLine !== undefined ? `; shown=${startOffset}-${endLine}` : ''}${version}]`;
  if (!out.truncated) {
    if (body.length === 0) return `${body}${body ? '\n' : ''}${meta}`;
    return `${body}\n${meta}`;
  }
  const parts = ['[read_file truncated'];
  if (out.next_offset !== undefined && out.next_offset !== null) {
    parts.push(`next_offset=${out.next_offset}`);
  }
  if (out.next_column !== undefined && out.next_column !== null) {
    parts.push(`next_column=${out.next_column}`);
  }
  if (out.total_lines !== undefined && out.total_lines !== null) {
    parts.push(`total_lines=${out.total_lines}`);
  }
  const marker = `${parts.join('; ')}]`;
  const separator = body.length > 0 && !body.endsWith('\n') ? '\n' : '';
  const readMore =
    out.next_offset !== undefined && out.next_offset !== null
      ? `read_more=read_file(path=${JSON.stringify(path)}, offset=${out.next_offset}, column=${out.next_column ?? 1}, limit=${limit}${opts.lineNumbers ? ', line_numbers=true' : ''})`
      : 'read_more=unavailable (file size limit reached)';
  return `${body}${separator}${marker}\n${readMore}`;
}

function parseLimit(raw: unknown): number {
  return typeof raw === 'number' && Number.isFinite(raw)
    ? Math.min(2_000, Math.max(1, Math.floor(raw)))
    : 2_000;
}

function parsePosition(raw: unknown): number | null {
  return typeof raw === 'number' && Number.isFinite(raw) ? Math.max(1, Math.floor(raw)) : null;
}

export async function toolReadFile(root: string, call: ToolCall): Promise<string> {
  const d = decideTool('read_file', call.args, 'manual');
  if (!d.allowed) throw new Error(d.reason ?? t('tool.forbiddenPath'));
  const path = strArg(call.args, 'path', '');
  if (!path) throw new Error('path gerekli');
  const limit = parseLimit(call.args.limit);
  const offset = parsePosition(call.args.offset);
  const column = parsePosition(call.args.column);
  const lineNumbers = call.args.line_numbers === true;
  const out = await getToolRuntime().readFile(root, path, {
    limit,
    ...(offset !== null ? { offset } : {}),
    ...(column !== null ? { column } : {}),
  });
  return formatReadFileResult(path, limit, out, {
    lineNumbers,
    ...(offset !== null ? { offset } : {}),
    ...(column !== null ? { column } : {}),
  });
}

/** `read_files` üst sınırı — tek çağrıda çok fazla dosya bağlamı şişirmesin. */
export const READ_FILES_MAX = 10;
/** Toplu okumada tüm dosyaların toplam metin bütçesi (≈256 KiB). */
export const READ_FILES_TOTAL_BYTES = 256 * 1024;

interface ReadFilesEntry {
  path: string;
  limit?: number;
  offset?: number | null;
  column?: number | null;
}

function utf8Length(text: string): number {
  return new TextEncoder().encode(text).length;
}

function parseReadFilesEntries(raw: unknown[]): ReadFilesEntry[] {
  const seen = new Set<string>();
  const out: ReadFilesEntry[] = [];
  for (const item of raw) {
    let entry: ReadFilesEntry | null = null;
    if (typeof item === 'string') {
      const p = item.trim();
      if (p) entry = { path: p };
    } else if (item && typeof item === 'object') {
      const obj = item as Record<string, unknown>;
      const p = typeof obj.path === 'string' ? obj.path.trim() : '';
      if (p) {
        entry = { path: p };
        if (typeof obj.limit === 'number' && Number.isFinite(obj.limit)) {
          entry.limit = parseLimit(obj.limit);
        }
        if (typeof obj.offset === 'number' && Number.isFinite(obj.offset)) {
          entry.offset = parsePosition(obj.offset);
        }
        if (typeof obj.column === 'number' && Number.isFinite(obj.column)) {
          entry.column = parsePosition(obj.column);
        }
      }
    }
    if (!entry) continue;
    const key = `${entry.path}\u0000${entry.limit ?? ''}\u0000${entry.offset ?? ''}\u0000${entry.column ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(entry);
    if (out.length >= READ_FILES_MAX) break;
  }
  return out;
}

/**
 * Birden çok dosyayı tek araç turunda paralel okur. Her dosya için yol
 * güvenlik kapısı (`decideTool`) ayrı ayrı uygulanır; tek dosyanın hatası
 * diğerlerini düşürmez. Sonuç `=== path ===` başlıklarıyla birleştirilir.
 *
 * Her girdi düz yol veya `{path, offset, column, limit}` olabilir. Toplam
 * çıktı `READ_FILES_TOTAL_BYTES` bütçesini aşarsa sonraki dosyalar okunmadan
 * atlanır (bağlam şişmesi engellenir).
 */
export async function toolReadFiles(root: string, call: ToolCall): Promise<string> {
  const raw = call.args.paths;
  if (!Array.isArray(raw)) throw new Error('paths gerekli');
  const entries = parseReadFilesEntries(raw);
  if (entries.length === 0) throw new Error('paths gerekli');
  const defaultLimit = parseLimit(call.args.limit);
  const defaultOffset = parsePosition(call.args.offset);
  const defaultColumn = parsePosition(call.args.column);
  const lineNumbers = call.args.line_numbers === true;
  const runtime = getToolRuntime();
  const parts = await Promise.all(
    entries.map(async (entry) => {
      const limit = entry.limit ?? defaultLimit;
      const offset = entry.offset !== undefined ? entry.offset : defaultOffset;
      const column = entry.column !== undefined ? entry.column : defaultColumn;
      const d = decideTool('read_file', { path: entry.path }, 'manual');
      if (!d.allowed)
        return {
          path: entry.path,
          text: `=== ${entry.path} ===\n[error: ${d.reason ?? t('tool.forbiddenPath')}]`,
        };
      try {
        const out = await runtime.readFile(root, entry.path, {
          limit,
          ...(offset !== null ? { offset } : {}),
          ...(column !== null ? { column } : {}),
        });
        const formatted = formatReadFileResult(entry.path, limit, out, {
          lineNumbers,
          ...(offset !== null ? { offset } : {}),
          ...(column !== null ? { column } : {}),
        });
        return { path: entry.path, text: `=== ${entry.path} ===\n${formatted}` };
      } catch (e) {
        return {
          path: entry.path,
          text: `=== ${entry.path} ===\n[error: ${e instanceof Error ? e.message : String(e)}]`,
        };
      }
    }),
  );
  let used = 0;
  const budgeted = parts.map((part) => {
    const size = utf8Length(part.text);
    if (used + size > READ_FILES_TOTAL_BYTES) {
      return `=== ${part.path} ===\n[skipped: read_files total budget (${READ_FILES_TOTAL_BYTES} bytes) exceeded; read this file separately]`;
    }
    used += size;
    return part.text;
  });
  return budgeted.join('\n\n');
}

export async function toolGrep(root: string, call: ToolCall): Promise<string> {
  const d = decideTool('grep', call.args, 'manual');
  if (!d.allowed) throw new Error(d.reason ?? t('tool.forbiddenPath'));
  const pattern = strArg(call.args, 'pattern', '');
  if (!pattern) throw new Error('pattern gerekli');
  const path = strArg(call.args, 'path', '');
  const regex = call.args.regex === true;
  const include = strArg(call.args, 'include', '');
  const caseSensitive = call.args.caseSensitive !== false;
  const limitRaw = call.args.limit;
  const limit =
    typeof limitRaw === 'number' && Number.isFinite(limitRaw)
      ? Math.min(2_000, Math.max(1, Math.floor(limitRaw)))
      : null;
  const hits = await getToolRuntime().grep(root, pattern, {
    ...(path ? { path } : {}),
    ...(regex ? { regex: true } : {}),
    ...(include ? { include } : {}),
    ...(caseSensitive === false ? { caseSensitive: false } : {}),
    ...(limit !== null ? { limit } : {}),
  });
  if (hits.length === 0) return t('tool.noMatch');
  return hits.map((h) => `${h.path}:${h.line}: ${h.text}`).join('\n');
}

export async function toolGlob(root: string, call: ToolCall): Promise<string> {
  const d = decideTool('glob', call.args, 'manual');
  if (!d.allowed) throw new Error(d.reason ?? t('tool.forbiddenPath'));
  const pattern = strArg(call.args, 'pattern', '');
  if (!pattern) throw new Error('pattern gerekli');
  const path = strArg(call.args, 'path', '');
  const hits = await getToolRuntime().glob(root, pattern, path ? { path } : {});
  if (hits.length === 0) return t('tool.noMatch');
  return hits.map((e) => `${e.is_dir ? 'dir  ' : 'file '} ${e.name}`).join('\n');
}

export async function runFsTool(root: string, call: ToolCall): Promise<string> {
  if (call.name === 'list_dir') return toolListDir(root, call);
  if (call.name === 'read_file') return toolReadFile(root, call);
  if (call.name === 'read_files') return toolReadFiles(root, call);
  if (call.name === 'grep') return toolGrep(root, call);
  if (call.name === 'glob') return toolGlob(root, call);
  throw new Error(`bilinmeyen fs aracı: ${call.name}`);
}
