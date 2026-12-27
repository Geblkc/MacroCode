/**
 * Faz E — Shell aracı (onaylı + allowlist'li).
 *
 * P0.2: komut artık `exec_cmd_stream` üzerinden canlı akar; timeout komut
 * türüne göre belirlenir (test/build/normal) ve `timeoutMs` argümanı ile
 * çağrı bazında ayarlanabilir. Sıfırdan farklı çıkış kodu / iptal / timeout
 * başarısız tool sonucu olarak fırlatılır (eskiden `ok: true` görünüyordu).
 */
import { strArg } from '../toolspec';
import type { ToolCall } from '../types';
import { decideTool, isPathSafe } from '../policy';
import { DEFAULT_COMMAND_POLICY } from '../commandPolicy';
import type { ApprovalMode, CommandPolicy } from '../types';
import { t } from '../../i18n/core';

export interface ExecResult {
  stdout: string;
  code: number;
  truncated: boolean;
}

interface ExecOut {
  stdout: string;
  stderr: string;
  /** Rust backend'in ortak output policy'den geçirdiği model payload'ı. */
  output?: string;
  artifact?: {
    path: string;
    bytes: number;
    lines: number;
    summary: string;
  };
  hard?: boolean;
  /** Drain timeout nedeniyle yakalama eksik tamamlandıysa Rust işaretler. */
  capture_incomplete?: boolean;
  code: number;
  truncated: boolean;
  cancelled?: boolean;
  timed_out?: boolean;
}

/** P0.2 — Rust `ExecEvent` ile birebir (tag: `k`). */
type ExecEvent =
  | { k: 'stdout'; data: string }
  | { k: 'stderr'; data: string }
  | { k: 'exit'; code: number; truncated: boolean; cancelled: boolean; timed_out: boolean };

export type ExecStream = 'stdout' | 'stderr';

export const EXEC_TIMEOUT_MIN_MS = 1_000;
export const EXEC_TIMEOUT_MAX_MS = 600_000;
/** Normal komut varsayılanı (eski 15 sn yerine). */
export const EXEC_TIMEOUT_NORMAL_MS = 30_000;
/** Test/check/lint varsayılanı. */
export const EXEC_TIMEOUT_TEST_MS = 120_000;
/** Build/install/paketleme varsayılanı. */
export const EXEC_TIMEOUT_BUILD_MS = 300_000;

function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

/**
 * Komut türüne göre makul varsayılan timeout. Model `timeoutMs` vermezse
 * kullanılır; ayarlardan gelen genel üst sınır `maxTimeoutMs` ile kırpılır.
 */
export function execTimeoutFor(cmd: string, args: string[]): number {
  const c = cmd.trim();
  const sub = (args[0] ?? '').toLowerCase();
  const second = (args[1] ?? '').toLowerCase();
  const joined = `${sub} ${second}`;

  // Paket yöneticileri: build/install uzun, test orta, diğer kısa.
  if (c === 'npm' || c === 'pnpm' || c === 'yarn' || c === 'bun') {
    if (/(build|bundle|package|install|ci|publish)/.test(joined)) return EXEC_TIMEOUT_BUILD_MS;
    if (sub === 'test' || sub === 'run') {
      return /(test|check|lint|typecheck)/.test(joined)
        ? EXEC_TIMEOUT_TEST_MS
        : EXEC_TIMEOUT_BUILD_MS;
    }
    return EXEC_TIMEOUT_NORMAL_MS;
  }
  if (c === 'cargo') {
    if (sub === 'build' || sub === 'install' || sub === 'publish') return EXEC_TIMEOUT_BUILD_MS;
    if (['test', 'check', 'clippy', 'bench', 'doc'].includes(sub)) return EXEC_TIMEOUT_TEST_MS;
    return EXEC_TIMEOUT_NORMAL_MS;
  }
  if (['go', 'mvn', 'gradle', 'make', 'cmake', 'dotnet', 'swift'].includes(c)) {
    if (/(build|install|package|release|assemble)/.test(joined)) return EXEC_TIMEOUT_BUILD_MS;
    return EXEC_TIMEOUT_TEST_MS;
  }
  if (['pytest', 'vitest', 'jest', 'tsc', 'eslint', 'prettier', 'ruff', 'mypy'].includes(c)) {
    return EXEC_TIMEOUT_TEST_MS;
  }
  return EXEC_TIMEOUT_NORMAL_MS;
}

function numericTimeout(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) {
    return Number(v);
  }
  return undefined;
}

/**
 * Çağrı timeout'u: açık `timeoutMs` > komut türü varsayılanı; sonra
 * [1 sn, ayar üst sınırı] aralığına kırpılır. Rust tarafı ayrıca 600 sn
 * tavanını uygular (savunma katmanı).
 */
export function resolveExecTimeout(
  call: ToolCall,
  cmd: string,
  args: string[],
  maxTimeoutMs?: number,
): number {
  const upper = Math.max(
    EXEC_TIMEOUT_MIN_MS,
    Math.min(EXEC_TIMEOUT_MAX_MS, maxTimeoutMs ?? EXEC_TIMEOUT_MAX_MS),
  );
  const explicit = numericTimeout(call.args.timeoutMs);
  const chosen = explicit ?? execTimeoutFor(cmd, args);
  return Math.max(EXEC_TIMEOUT_MIN_MS, Math.min(upper, Math.round(chosen)));
}

async function invokeExec(
  args: Record<string, unknown>,
  onStream?: (stream: ExecStream, data: string) => void,
): Promise<ExecOut> {
  if (isTauriRuntime()) {
    const { invoke, Channel } = await import('@tauri-apps/api/core');
    const channel = new Channel<ExecEvent>((ev) => {
      if (ev.k === 'stdout') onStream?.('stdout', ev.data);
      else if (ev.k === 'stderr') onStream?.('stderr', ev.data);
    });
    return invoke<ExecOut>('exec_cmd_stream', { ...args, onEvent: channel });
  }
  throw new Error(`exec_cmd_stream yalnızca Tauri'de çalışır`);
}

/** Çalışan bir exec'i iptal eder (kart üzerindeki durdur düğmesi). */
export async function cancelExec(runId: string): Promise<boolean> {
  if (!isTauriRuntime() || !runId) return false;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    return await invoke<boolean>('exec_cancel', { runId });
  } catch {
    return false;
  }
}

function formatExecOut(out: ExecOut): string {
  // Yeni backend çıktıyı already modele hazır gönderir (medium/hard payload'ı
  // da artifact bilgisini içerir). Eski mock/backend sözleşmesi korunur.
  const text =
    typeof out.output === 'string'
      ? out.output
      : (() => {
          const tail = out.truncated ? `\n${t('tool.outputTruncated')}` : '';
          const errPart = out.stderr ? `\n[stderr]\n${out.stderr}` : '';
          return `[exit ${out.code}]\n${out.stdout}${errPart}${tail}`;
        })();
  const hasIncompleteMarker = text
    .split(/\r?\n/)
    .some((line) => line.trim() === 'capture_incomplete=true');
  if (out.capture_incomplete && !hasIncompleteMarker) {
    return `${text}\ncapture_incomplete=true`;
  }
  return text;
}

export async function toolExec(
  root: string,
  call: ToolCall,
  mode: ApprovalMode = 'manual',
  opts?: {
    /** Kullanıcı onaylı (resolve yolundan) — yalnızca `createAgentRun.resolve`
     *  bunu true geçirir; başka hiçbir yol exec'i çalıştıramaz. */
    approved?: boolean;
    /** Faz 6: ayarlardan gelen özel allowlist (Rust'a invoke öncesi karara dahil). */
    extraAllow?: Record<string, string[][]>;
    /** P0.2: canlı çıktı parçaları (stdout/stderr). */
    onStream?: (stream: ExecStream, data: string) => void;
    /** P0.2: ayarlardan genel timeout üst sınırı (ms). */
    maxTimeoutMs?: number;
    /**
     * `exec_readonly` yolu: güvenli salt-okunur komutlar onaysız, yan etkili
     * allowlist komutları onaylı çalışır. Rust'a `readOnly` bayrağı geçirilir
     * (çift savunma: onaysız yolda yalnızca `_readOnly` tablosu kabul edilir).
     */
    readOnly?: boolean;
    /**
     * Komut kademesi (global ayar). Verilmezse `ask` (eski davranış).
     * Karar burada **yeniden** verilir: agent döngüsü kademeyi zaten
     * uyguluyor, ancak `toolExec` başka yollardan (test, doğrudan çağrı) da
     * gelebilir → uygulama kapısı aynı kuralı tekrar denetler.
     */
    commandPolicy?: CommandPolicy;
  },
): Promise<string> {
  const toolName = opts?.readOnly ? 'exec_readonly' : 'exec';
  const commandPolicy = opts?.commandPolicy ?? DEFAULT_COMMAND_POLICY;
  const d = decideTool(toolName, call.args, mode, opts?.extraAllow ?? {}, commandPolicy);
  if (!d.allowed) throw new Error(d.reason ?? t('tool.forbiddenCommand'));
  if (!d.autoApproved && !opts?.approved) {
    throw new Error(`onay gerekli: ${strArg(call.args, 'cmd')} · /apply ile onayla`);
  }
  // İzin listesinde olmayan komut: yalnızca kullanıcı açıkça onayladığında
  // çalışır. Rust tarafı bu bayrakla allowlist kontrolünü atlar (yalnızca
  // o çağrı için; rm/predicate/jail kontrolleri yine de çalışır).
  // `exec_readonly` allowlist dışı komutları hiç kabul etmez.
  //
  // `full-access` (tümüne izin ver): allowlist hiç aranmaz ve onay kartı da
  // doğmadığı için `approved` gelmez → bayrak kademeden türetilir. Her iki
  // komut aracı için geçerlidir (plan/ask modundaki `exec_readonly` dahil).
  const fullAccess = commandPolicy === 'full-access';
  const allowUnlisted = fullAccess || (!opts?.readOnly && !!d.unlisted && !!opts?.approved);
  const cmd = strArg(call.args, 'cmd', '');
  const rawArgs = Array.isArray(call.args.args)
    ? (call.args.args as unknown[]).filter((a): a is string => typeof a === 'string')
    : [];
  const cwdRel = strArg(call.args, 'cwd', '');
  // M5: Rust tarafı cwd'yi koşulsuz jail'e sokar; burada erken/net hata ver.
  if (cwdRel && !isPathSafe(cwdRel)) {
    throw new Error(t('tool.cwdUnsafe', { cwd: cwdRel }));
  }
  // cwd jail: root + relative.
  const cwd = cwdRel ? `${root}/${cwdRel}` : root;
  // Faz 8 L3: kullanıcı allowlist uzantısı Rust tarafına da gönderilir
  // (TS kapısı geçse bile Rust reddetmesin → özellik uçtan uca çalışsın).
  const extraAllow = opts?.extraAllow ?? {};
  const timeoutMs = resolveExecTimeout(call, cmd, rawArgs, opts?.maxTimeoutMs);
  const out = await invokeExec(
    {
      runId: call.id,
      cmd,
      args: rawArgs,
      cwd,
      timeoutMs,
      root,
      extraAllow,
      allowUnlisted,
      // Onaysız salt-okunur yol: Rust yalnızca `_readOnly` tablosundaki
      // komutları kabul eder (TS policy atlatılsa bile). `full-access`
      // kullanıcının açık "tümüne izin ver" kararıdır → tablo zorlanmaz
      // (rm/predicate/jail sert kilitleri Rust'ta yine çalışır).
      readOnly: !!opts?.readOnly && !opts?.approved && !fullAccess,
      // Komut kademesi kill-switch'i: `off` → Rust allowlist'ten ÖNCE
      // reddeder (TS policy atlatılsa bile komut çalışmaz).
      commandsEnabled: commandPolicy !== 'off',
    },
    opts?.onStream,
  );
  // P0.2: iptal/timeout ve sıfırdan farklı çıkış kodu artık BAŞARISIZDIR.
  // Agent bunu `tool_result ok:false` olarak görür ve düzeltme turu atabilir.
  if (out.cancelled) {
    throw new Error(`${t('tool.execCancelled')}\n${formatExecOut(out)}`);
  }
  if (out.timed_out) {
    throw new Error(`${t('tool.execTimeout')}\n${formatExecOut(out)}`);
  }
  const text = formatExecOut(out);
  if (out.code !== 0) throw new Error(text);
  return text;
}
