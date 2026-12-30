/**
 * ACP host — ajanın istemciye yönelttiği isteklerin karşılanması.
 *
 * ACP çift yönlüdür: ajan `fs/read_text_file`, `fs/write_text_file`,
 * `terminal/*` ve `session/request_permission` istekleri gönderir. Bu modül
 * onları MacroCode'un **workspace jail** ve **onay politikasından** geçirerek
 * yanıtlar.
 *
 * Saf yol yardımcıları (`toWorkspaceRelative`, `isJailedPath`) test edilir;
 * dosya/terminal uygulayıcıları varsayılan olarak Rust komutlarına
 * (`read_file_full`, `apply_patch`, `exec_cmd_stream`) bağlanır ve test için
 * enjekte edilebilir.
 */
import { AcpError } from './protocol';
import { DEFAULT_COMMAND_POLICY, normalizeCommandPolicy } from '../commandPolicy';
import type { ApprovalMode, CommandPolicy } from '../types';

/**
 * ACP terminali kademe altında açık mı?
 *
 * `off` → komut çalıştırma tümüyle kapalı (kill-switch).
 * `readonly` → ACP terminali güvenli inceleme ayrımı yapmaz (`allowUnlisted:
 *   true` ile serbest çalışır) → yan etkili komut riskine karşı kapalı.
 * `ask` / `auto-allowlist` → değişiklik yok (izin akışı yine ajan tarafında).
 */
export function commandPolicyAllowsAcpTerminal(policy: CommandPolicy): boolean {
  return policy !== 'off' && policy !== 'readonly';
}

/** ACP ajanının gördüğü mutlak yolu workspace-göreli yola çevirir.
 *
 *  Jail: kök dışına çıkan yol (`..`, başka kök, mutlak sızma) `null` döner.
 *  Windows/Unix ayırıcı farkı normalize edilir; kök eşleşmesi büyük/küçük harf
 *  duyarsız yapılır (Windows).
 */
export function toWorkspaceRelative(root: string, absPath: string): string | null {
  if (!root || !absPath) return null;
  const norm = (s: string): string => s.replace(/\\/g, '/').replace(/\/+$/, '');
  const r = norm(root);
  const p = norm(absPath);
  const isWin = /^[a-zA-Z]:/.test(r);
  const lower = (s: string): string => (isWin ? s.toLowerCase() : s);
  if (lower(p) === lower(r)) return '.';
  const prefix = `${lower(r)}/`;
  if (!lower(p).startsWith(prefix)) return null;
  const rel = p.slice(r.length + 1);
  if (!rel) return '.';
  // `..` segmenti sızmasın (normalize edilmiş olsa bile ikinci savunma).
  if (rel.split('/').some((seg) => seg === '..')) return null;
  return rel;
}

/** Mutlak yol workspace içinde mi? */
export function isJailedPath(root: string, absPath: string): boolean {
  return toWorkspaceRelative(root, absPath) !== null;
}

// ── Enjekte edilebilir uygulayıcılar ──────────────────────────────────────

export interface AcpFileReadResult {
  content: string;
}

export interface AcpExecOptions {
  runId: string;
  command: string;
  args: string[];
  /** Workspace-göreli cwd (boş = kök). */
  cwd: string;
  root: string;
  env: Record<string, string>;
  timeoutMs?: number;
  /** Komut kademesi kill-switch'i (`off`) — Rust allowlist'ten ÖNCE reddeder. */
  commandsEnabled?: boolean;
  /** Çıktı parçaları; terminal akışı için `startTerminal` atar. */
  onData?: (stream: 'stdout' | 'stderr', data: string) => void;
}

export interface AcpExecResult {
  output: string;
  exitCode: number;
  truncated: boolean;
  cancelled: boolean;
  timedOut: boolean;
}

export interface AcpHostImpl {
  /** Workspace-göreli yolu okur (jail zaten uygulanmış). */
  readFile: (relPath: string, line?: number, limit?: number) => Promise<AcpFileReadResult>;
  /** Workspace-göreli yola tüm içeriği yazar (yedekli, atomik). */
  writeFile: (relPath: string, content: string) => Promise<void>;
  /** Komut çalıştırır; çıktı akışı `onData` ile bildirilir. */
  exec: (opts: AcpExecOptions) => Promise<AcpExecResult>;
  /** Çalışan komutu iptal eder. */
  cancelExec: (runId: string) => Promise<void>;
}

/** Rust'a bağlı varsayılan uygulayıcılar (Tauri runtime dışında açık hata). */
export function defaultAcpHostImpl(rootRef: { value: string }): AcpHostImpl {
  const tauri = (): boolean => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
  return {
    async readFile(relPath, line, limit): Promise<AcpFileReadResult> {
      if (!tauri()) throw new Error('acp: fs okuma yalnızca Tauri çalışma zamanında');
      const { invoke } = await import('@tauri-apps/api/core');
      const content = await invoke<string>('read_file_full', {
        root: rootRef.value,
        path: relPath,
      });
      if (line === undefined && limit === undefined) return { content };
      const lines = content.split('\n');
      const start = Math.max(0, (line ?? 1) - 1);
      const count = limit ?? Math.max(0, lines.length - start);
      return { content: lines.slice(start, start + count).join('\n') };
    },
    async writeFile(relPath, content): Promise<void> {
      if (!tauri()) throw new Error('acp: fs yazma yalnızca Tauri çalışma zamanında');
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('apply_patch', { root: rootRef.value, path: relPath, content });
    },
    async exec(opts): Promise<AcpExecResult> {
      if (!tauri()) throw new Error('acp: terminal yalnızca Tauri çalışma zamanında');
      const { invoke, Channel } = await import('@tauri-apps/api/core');
      type ExecEvent =
        | { k: 'stdout'; data: string }
        | { k: 'stderr'; data: string }
        | { k: 'exit'; code: number; truncated: boolean; cancelled: boolean; timed_out: boolean };
      const channel = new Channel<ExecEvent>((ev) => {
        if (ev.k === 'stdout') opts.onData?.('stdout', ev.data);
        else if (ev.k === 'stderr') opts.onData?.('stderr', ev.data);
      });
      const out = await invoke<{
        output?: string;
        stdout: string;
        stderr: string;
        code: number;
        truncated: boolean;
        cancelled?: boolean;
        timed_out?: boolean;
      }>('exec_cmd_stream', {
        runId: opts.runId,
        cmd: opts.command,
        args: opts.args,
        cwd: opts.cwd ? `${opts.root}/${opts.cwd}` : opts.root,
        timeoutMs: opts.timeoutMs ?? null,
        root: opts.root,
        extraAllow: null,
        // ACP terminali yalnızca kullanıcı izin verdikten sonra çağrılır (izin
        // akışı `session/request_permission` ile sorulur) — allowlist dışı
        // komutlar bu yüzden burada serbest bırakılır. Sert kapılar (rm,
        // komut-çalıştıran flag'ler, dosya argümanı jail'i) yine uygulanır.
        allowUnlisted: true,
        readOnly: false,
        commandsEnabled: opts.commandsEnabled !== false,
        // ACP `terminal/create` env listesi: yalnız bu isteğe özel ek ortam
        // değişkenleri. `null` = devral (mevcut ortam korunur).
        env: Object.keys(opts.env).length > 0 ? opts.env : null,
        onEvent: channel,
      });
      const output = typeof out.output === 'string' ? out.output : out.stdout;
      return {
        output,
        exitCode: out.code,
        truncated: out.truncated,
        cancelled: out.cancelled === true,
        timedOut: out.timed_out === true,
      };
    },
    async cancelExec(runId): Promise<void> {
      if (!tauri()) return;
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('exec_cancel', { runId }).catch(() => {});
    },
  };
}

// ── Host istek yönlendirmesi ──────────────────────────────────────────────

export interface AcpHostOptions {
  /** Workspace kökü (mutlak). */
  root: string;
  /** Terminal isteklerine izin verilsin mi (onay modu `auto-read` → hayır). */
  allowTerminal: boolean;
  /**
   * Yerel onay modu: `auto-read` → dosya yazma kapalı; `auto-edit` → doğrudan
   * yaz; `manual` → `approveWrite` onayı gerekir. Verilmezse `manual` (güvenli
   * varsayılan: onaylayıcı yoksa yazma reddedilir).
   */
  approvalMode?: ApprovalMode;
  /** `manual` modda `fs/write_text_file` için kullanıcı onayı (yoksa ret). */
  approveWrite?: (req: { relPath: string; content: string }) => Promise<boolean>;
  /**
   * Komut kademesi (global kullanıcı ayarı). `off` ve `readonly` kademelerinde
   * ACP ajanının terminal istekleri de kapalıdır: ajan kendi komutlarını
   * çalıştıramaz — kademe komut yetkisini daraltan bir eksendir ve ACP
   * terminali güvenli inceleme ayrımı yapmaz (`allowUnlisted: true`).
   */
  commandPolicy?: CommandPolicy;
  /**
   * Canlı kademe okuyucu: verilirse `commandPolicy`'yi her terminal isteğinde
   * ezer → kullanıcı açık ACP oturumunda kademeyi daraltırsa bir sonraki
   * terminal isteği anında reddedilir.
   */
  getCommandPolicy?: () => CommandPolicy;
  impl?: AcpHostImpl;
  /** Yol okuma/yazma tanılama kancası. */
  onFileAccess?: (kind: 'read' | 'write', relPath: string) => void;
}

export interface AcpHostBinding {
  /** `client.setRequestHandler` için tüm metotları bağlar. */
  attach(client: {
    setRequestHandler(method: string, handler: (params: unknown) => Promise<unknown>): void;
  }): void;
  /** Açık terminalleri kapatır. */
  dispose(): Promise<void>;
}

interface LocalTerminal {
  impl: AcpHostImpl;
  runOpts: AcpExecOptions;
  output: string;
  truncated: boolean;
  done: boolean;
  exit: { exitCode?: number; signal?: string } | null;
  exitPromise: Promise<void>;
  resolveExit: () => void;
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function invalidParams(message: string): AcpError {
  return new AcpError(message, -32602);
}

/**
 * Host isteklerini işleyen bağlayıcıyı kurar.
 *
 * Kabul edilen metotlar: `fs/read_text_file`, `fs/write_text_file`,
 * `terminal/create`, `terminal/output`, `terminal/wait_for_exit`,
 * `terminal/kill`, `terminal/release`.
 */
export function createAcpHost(opts: AcpHostOptions): AcpHostBinding {
  const rootRef = { value: opts.root };
  const impl = opts.impl ?? defaultAcpHostImpl(rootRef);
  const root = opts.root;
  const terminals = new Map<string, LocalTerminal>();
  let seq = 0;

  function readCommandPolicy(): CommandPolicy {
    try {
      const live = opts.getCommandPolicy?.();
      if (live) return normalizeCommandPolicy(live);
    } catch {
      // Okuyucu bozuksa güvenli varsayılan (kademe asla genişlemez).
    }
    return normalizeCommandPolicy(opts.commandPolicy, DEFAULT_COMMAND_POLICY);
  }

  function resolveRelative(rawPath: string): string {
    const rel = toWorkspaceRelative(root, rawPath);
    if (rel === null) throw invalidParams(`acp: yol workspace dışında: ${rawPath}`);
    return rel;
  }

  function requireTerminal(id: string): LocalTerminal {
    const t = terminals.get(id);
    if (!t) throw invalidParams(`acp: bilinmeyen terminal: ${id}`);
    return t;
  }

  function startTerminal(params: {
    sessionId: string;
    command: string;
    args: string[];
    cwd: string;
    env: Record<string, string>;
  }): LocalTerminal {
    const id = `acp-term-${params.sessionId}-${++seq}`;
    let resolveExit: () => void = () => {};
    const exitPromise = new Promise<void>((resolve) => {
      resolveExit = resolve;
    });
    const t: LocalTerminal = {
      impl,
      runOpts: {
        runId: id,
        command: params.command,
        args: params.args,
        cwd: params.cwd,
        root,
        env: params.env,
        // Kademe `off` değilse açık; `terminal/create` zaten kademe kapısından
        // geçti (bu ikinci hat: ajan `invoke`u doğrudan hedeflerse de çalışmaz).
        commandsEnabled: commandPolicyAllowsAcpTerminal(readCommandPolicy()),
      },
      output: '',
      truncated: false,
      done: false,
      exit: null,
      exitPromise,
      resolveExit,
    };
    terminals.set(id, t);
    void (async () => {
      try {
        const res = await impl.exec({
          ...t.runOpts,
          onData: (_stream, data) => {
            t.output += data;
          },
        });
        t.output = t.output || res.output;
        t.truncated = res.truncated;
        t.exit = res.cancelled ? { signal: 'cancelled' } : { exitCode: res.exitCode };
      } catch (e) {
        t.output += `\n${e instanceof Error ? e.message : String(e)}`;
        t.exit = { exitCode: -1 };
      } finally {
        t.done = true;
        t.resolveExit();
      }
    })();
    return t;
  }

  return {
    attach(client): void {
      client.setRequestHandler('fs/read_text_file', async (params) => {
        const p = asRecord(params);
        const rawPath = typeof p?.path === 'string' ? p.path : '';
        if (!rawPath) throw invalidParams('acp: fs/read_text_file.path eksik');
        const rel = resolveRelative(rawPath);
        opts.onFileAccess?.('read', rel);
        const line = typeof p?.line === 'number' ? p.line : undefined;
        const limit = typeof p?.limit === 'number' ? p.limit : undefined;
        const { content } = await impl.readFile(rel, line, limit);
        return { content };
      });

      client.setRequestHandler('fs/write_text_file', async (params) => {
        const p = asRecord(params);
        const rawPath = typeof p?.path === 'string' ? p.path : '';
        if (!rawPath) throw invalidParams('acp: fs/write_text_file.path eksik');
        if (typeof p?.content !== 'string') {
          throw invalidParams('acp: fs/write_text_file.content eksik');
        }
        const rel = resolveRelative(rawPath);
        // Onay modu kapısı: `auto-read` (salt-okunur keşif) yazmayı tümüyle
        // kapatır; `manual` kullanıcı onayı ister. Varsayılan `manual`dir.
        const approvalMode: ApprovalMode = opts.approvalMode ?? 'manual';
        if (approvalMode === 'auto-read') {
          throw new AcpError('acp: dosya yazma bu onay modunda kapalı (auto-read)', -32603);
        }
        if (approvalMode !== 'auto-edit') {
          const approved = opts.approveWrite
            ? await opts.approveWrite({ relPath: rel, content: p.content })
            : false;
          if (!approved) {
            throw new AcpError(
              'acp: dosya yazma kullanıcı onayı gerektiriyor (manual) — onaylayıcı yok veya reddetti',
              -32603,
            );
          }
        }
        await impl.writeFile(rel, p.content);
        opts.onFileAccess?.('write', rel);
        return null;
      });

      client.setRequestHandler('terminal/create', async (params) => {
        if (!opts.allowTerminal) {
          throw new AcpError('acp: terminal bu onay modunda kapalı (auto-read)', -32603);
        }
        // Komut kademesi: `off` / `readonly` → ACP ajanı kendi komutlarını
        // çalıştıramaz (kademe her istekte taze okunur).
        const policy = readCommandPolicy();
        if (!commandPolicyAllowsAcpTerminal(policy)) {
          throw new AcpError(`acp: terminal komut kademesi nedeniyle kapalı (${policy})`, -32603);
        }
        const p = asRecord(params);
        const command = typeof p?.command === 'string' ? p.command : '';
        if (!command.trim()) throw invalidParams('acp: terminal komutu boş');
        const args = Array.isArray(p?.args)
          ? p.args.filter((a): a is string => typeof a === 'string')
          : [];
        const cwdRaw = typeof p?.cwd === 'string' ? p.cwd : '';
        const cwd = cwdRaw ? resolveRelative(cwdRaw) : '';
        const env: Record<string, string> = {};
        if (Array.isArray(p?.env)) {
          for (const raw of p.env) {
            const e = asRecord(raw);
            if (e && typeof e.name === 'string' && typeof e.value === 'string') {
              env[e.name] = e.value;
            }
          }
        }
        const sessionId = typeof p?.sessionId === 'string' ? p.sessionId : 'session';
        const t = startTerminal({ sessionId, command, args, cwd, env });
        return { terminalId: t.runOpts.runId };
      });

      client.setRequestHandler('terminal/output', async (params) => {
        const id = asRecord(params)?.terminalId;
        if (typeof id !== 'string') throw invalidParams('acp: terminalId eksik');
        const t = requireTerminal(id);
        return {
          output: t.output,
          truncated: t.truncated,
          ...(t.exit ? { exitStatus: t.exit } : {}),
        };
      });

      client.setRequestHandler('terminal/wait_for_exit', async (params) => {
        const id = asRecord(params)?.terminalId;
        if (typeof id !== 'string') throw invalidParams('acp: terminalId eksik');
        const t = requireTerminal(id);
        if (t.exit) return t.exit;
        await t.exitPromise;
        return t.exit ?? {};
      });

      client.setRequestHandler('terminal/kill', async (params) => {
        const id = asRecord(params)?.terminalId;
        if (typeof id !== 'string') throw invalidParams('acp: terminalId eksik');
        const t = requireTerminal(id);
        await t.impl.cancelExec(t.runOpts.runId).catch(() => {});
        await t.exitPromise;
        return null;
      });

      client.setRequestHandler('terminal/release', async (params) => {
        const id = asRecord(params)?.terminalId;
        if (typeof id !== 'string') throw invalidParams('acp: terminalId eksik');
        const t = terminals.get(id);
        if (t && !t.done) await t.impl.cancelExec(t.runOpts.runId).catch(() => {});
        terminals.delete(id);
        return null;
      });
    },

    async dispose(): Promise<void> {
      for (const t of terminals.values()) {
        if (!t.done) await t.impl.cancelExec(t.runOpts.runId).catch(() => {});
      }
      terminals.clear();
    },
  };
}
