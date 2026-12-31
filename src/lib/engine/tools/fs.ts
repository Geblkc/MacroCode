/**
 * Faz C — FS araçları (ToolRuntime üzerinden: masaüstünde Tauri, CLI'da Node).
 */
import { strArg } from '../toolspec';
import type { ToolCall } from '../types';
import { decideTool } from '../policy';
import { t } from '../../i18n/core';
import { getToolRuntime } from '../../runtime';
import type { DirEntry, ReadFileResult } from '../../runtime/types';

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
 */
function formatReadFileResult(path: string, limit: number, out: ReadFileResult): string {
  if (!out.truncated) return out.content;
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
  const separator = out.content.length > 0 && !out.content.endsWith('\n') ? '\n' : '';
  const readMore =
    out.next_offset !== undefined && out.next_offset !== null
      ? `read_more=read_file(path=${JSON.stringify(path)}, offset=${out.next_offset}, column=${out.next_column ?? 1}, limit=${limit})`
      : 'read_more=unavailable (file size limit reached)';
  return `${out.content}${separator}${marker}\n${readMore}`;
}

export async function toolReadFile(root: string, call: ToolCall): Promise<string> {
  const d = decideTool('read_file', call.args, 'manual');
  if (!d.allowed) throw new Error(d.reason ?? t('tool.forbiddenPath'));
  const path = strArg(call.args, 'path', '');
  if (!path) throw new Error('path gerekli');
  const limitRaw = call.args.limit;
  const limit =
    typeof limitRaw === 'number' && Number.isFinite(limitRaw)
      ? Math.min(2_000, Math.max(1, Math.floor(limitRaw)))
      : 2_000;
  const offsetRaw = call.args.offset;
  const offset =
    typeof offsetRaw === 'number' && Number.isFinite(offsetRaw)
      ? Math.max(1, Math.floor(offsetRaw))
      : null;
  const columnRaw = call.args.column;
  const column =
    typeof columnRaw === 'number' && Number.isFinite(columnRaw)
      ? Math.max(1, Math.floor(columnRaw))
      : null;
  const out = await getToolRuntime().readFile(root, path, {
    limit,
    ...(offset !== null ? { offset } : {}),
    ...(column !== null ? { column } : {}),
  });
  return formatReadFileResult(path, limit, out);
}

/** `read_files` üst sınırı — tek çağrıda çok fazla dosya bağlamı şişirmesin. */
export const READ_FILES_MAX = 10;

/**
 * Birden çok dosyayı tek araç turunda paralel okur. Her dosya için yol
 * güvenlik kapısı (`decideTool`) ayrı ayrı uygulanır; tek dosyanın hatası
 * diğerlerini düşürmez. Sonuç `=== path ===` başlıklarıyla birleştirilir.
 */
export async function toolReadFiles(root: string, call: ToolCall): Promise<string> {
  const raw = call.args.paths;
  if (!Array.isArray(raw)) throw new Error('paths gerekli');
  const paths = [
    ...new Set(
      raw
        .filter((p): p is string => typeof p === 'string')
        .map((p) => p.trim())
        .filter((p) => p.length > 0),
    ),
  ].slice(0, READ_FILES_MAX);
  if (paths.length === 0) throw new Error('paths gerekli');
  const limitRaw = call.args.limit;
  const limit =
    typeof limitRaw === 'number' && Number.isFinite(limitRaw)
      ? Math.min(2_000, Math.max(1, Math.floor(limitRaw)))
      : 2_000;
  const offsetRaw = call.args.offset;
  const offset =
    typeof offsetRaw === 'number' && Number.isFinite(offsetRaw)
      ? Math.max(1, Math.floor(offsetRaw))
      : null;
  const columnRaw = call.args.column;
  const column =
    typeof columnRaw === 'number' && Number.isFinite(columnRaw)
      ? Math.max(1, Math.floor(columnRaw))
      : null;
  const runtime = getToolRuntime();
  const parts = await Promise.all(
    paths.map(async (path) => {
      const d = decideTool('read_file', { path }, 'manual');
      if (!d.allowed) return `=== ${path} ===\n[error: ${d.reason ?? t('tool.forbiddenPath')}]`;
      try {
        const out = await runtime.readFile(root, path, {
          limit,
          ...(offset !== null ? { offset } : {}),
          ...(column !== null ? { column } : {}),
        });
        return `=== ${path} ===\n${formatReadFileResult(path, limit, out)}`;
      } catch (e) {
        return `=== ${path} ===\n[error: ${e instanceof Error ? e.message : String(e)}]`;
      }
    }),
  );
  return parts.join('\n\n');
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
