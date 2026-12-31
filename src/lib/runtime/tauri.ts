/**
 * TauriRuntime — mevcut `invoke` komutlarının runtime sözleşmesine adaptörü.
 *
 * Davranış birebir korunur: aynı komut adları, aynı argüman biçimleri
 * (Rust argümanları JS'de camelCase). Tauri dışında her metot açıklayıcı hata
 * fırlatır; çağıran taraf runtime seçimini `isTauri()` ile yapar.
 */
import { isTauri } from '../tauri';
import { secureRandomId } from '../randomId';
import type {
  DirEntry,
  ExecOut,
  ExecRequest,
  ExecStream,
  GlobOptions,
  GrepHit,
  GrepOptions,
  ReadFileOptions,
  ReadFileResult,
  ToolRuntime,
  WriteFileResult,
} from './types';

interface ExecEvent {
  k: 'stdout' | 'stderr' | 'exit';
  data?: string;
  code?: number;
  truncated?: boolean;
  cancelled?: boolean;
  timed_out?: boolean;
}

/**
 * Dinamik import tek seferlik önbelleğe alınır: eşzamanlı toplu çağrılar
 * (`read_files` gibi) aynı anda ilk import'u tetiklediğinde her biri ayrı
 * modül yükleme yapmasın (tek `Promise` paylaşılır).
 */
let corePromise: Promise<typeof import('@tauri-apps/api/core')> | null = null;

async function invokeRust<T>(cmd: string, args: Record<string, unknown>): Promise<T> {
  if (!isTauri()) {
    throw new Error(`${cmd} yalnızca Tauri'de çalışır`);
  }
  const { invoke } = await (corePromise ??= import('@tauri-apps/api/core'));
  return invoke<T>(cmd, args);
}

/** Rust backend'in ürettiği güvenli artifact adıyla aynı biçim. */
function createToolOutputName(): string {
  return `tool-output-${secureRandomId()}.log`;
}

/** Tauri invoke tabanlı runtime (masaüstü uygulaması). */
export function createTauriRuntime(): ToolRuntime {
  return {
    kind: 'tauri',
    listDir: (root, path) => invokeRust<DirEntry[]>('list_dir', { root, path }),
    readFile: (root, path, opts: ReadFileOptions = {}) =>
      invokeRust<ReadFileResult>('read_file', {
        root,
        path,
        limit: opts.limit ?? 2000,
        ...(opts.offset !== undefined ? { offset: opts.offset } : {}),
        ...(opts.column !== undefined ? { column: opts.column } : {}),
      }),
    readFileFull: async (root, path) => {
      try {
        return await invokeRust<string>('read_file_full', { root, path });
      } catch {
        const out = await invokeRust<ReadFileResult>('read_file', { root, path, limit: 1000 });
        return out.content;
      }
    },
    writeFile: (root, path, content) =>
      invokeRust<WriteFileResult>('write_file', { root, path, content }),
    applyPatch: async (root, path, content) => {
      await invokeRust<void>('apply_patch', { root, path, content });
    },
    grep: (root, pattern, opts: GrepOptions = {}) =>
      invokeRust<GrepHit[]>('grep_files', {
        root,
        pattern,
        path: opts.path || null,
        ...(opts.regex ? { regex: true } : {}),
        ...(opts.include ? { include: opts.include } : {}),
        ...(opts.caseSensitive === false ? { caseSensitive: false } : {}),
        ...(opts.limit !== undefined ? { limit: opts.limit } : {}),
      }),
    glob: (root, pattern, opts: GlobOptions = {}) =>
      invokeRust<DirEntry[]>('glob_files', { root, pattern, path: opts.path || null }),
    exec: async (req: ExecRequest, onStream?: (s: ExecStream, data: string) => void) => {
      if (!isTauri()) throw new Error(`exec_cmd_stream yalnızca Tauri'de çalışır`);
      const { invoke, Channel } = await import('@tauri-apps/api/core');
      const channel = new Channel<ExecEvent>((ev) => {
        if (ev.k === 'stdout' && typeof ev.data === 'string') onStream?.('stdout', ev.data);
        else if (ev.k === 'stderr' && typeof ev.data === 'string') onStream?.('stderr', ev.data);
      });
      return invoke<ExecOut>('exec_cmd_stream', {
        runId: req.runId,
        cmd: req.cmd,
        args: req.args,
        cwd: req.cwd,
        timeoutMs: req.timeoutMs,
        root: req.root,
        extraAllow: req.extraAllow,
        allowUnlisted: req.allowUnlisted,
        readOnly: req.readOnly,
        commandsEnabled: req.commandsEnabled,
        onEvent: channel,
      });
    },
    cancelExec: async (runId) => {
      if (!isTauri() || !runId) return false;
      try {
        return await invokeRust<boolean>('exec_cancel', { runId });
      } catch {
        return false;
      }
    },
    storeToolOutput: (root, content) =>
      invokeRust('store_tool_output', { root, name: createToolOutputName(), content }),
  };
}
