/**
 * ACP oturumu — ajan sürecini başlatır, el sıkışır, `session/prompt` gönderir
 * ve ajanın bildirim/isteklerini UI'ın anlayacağı olaylara çevirir.
 *
 * Katmanlar:
 *   protocol.ts  → tipler, doğrulayıcılar (saf)
 *   client.ts    → JSON-RPC çift yönlü çerçeve (transport bağımsız)
 *   host.ts      → ajanın fs/terminal isteklerini karşılama (workspace jail)
 *   session.ts   → bu dosya: oturum yaşam döngüsü + izin akışı
 */
import { AcpClient, type AcpTransport } from './client';
import { createAcpHost, type AcpHostImpl } from './host';
import {
  ACP_PROTOCOL_VERSION,
  AcpError,
  autoPermissionOutcome,
  clientCapabilities,
  parseInitializeResult,
  parsePermissionRequest,
  parsePromptResult,
  parseSessionNewResult,
  parseSessionUpdate,
  rejectOptionId,
  toolCallContentSummary,
  type AcpAgentCapabilities,
  type AcpPermissionOutcome,
  type AcpPermissionRequest,
  type AcpSessionUpdateNotification,
} from './protocol';
import { APP_NAME, APP_VERSION } from '../../appInfo';
import { normalizeCommandPolicy } from '../commandPolicy';
import type { ApprovalMode, CommandPolicy } from '../types';

/**
 * `session/cancel` bildiriminden sonra ajanın turu kapatması için tanınan
 * süre. Bu süre içinde `session/prompt` yanıtı gelmezse tur yerel olarak
 * iptal edilir (kullanıcı "Durdur" sonrası sonsuza kadar beklemesin).
 */
export const CANCEL_GRACE_MS = 5_000;

/** UI'ın dinlediği oturum olayları (saf veri; React yok). */
export type AcpSessionEvent =
  | { k: 'user_message'; text: string }
  | { k: 'agent_message'; delta: string }
  | { k: 'agent_thought'; delta: string }
  | {
      k: 'tool_call';
      toolCallId: string;
      title?: string;
      kind?: string;
      status?: string;
      summary?: string;
      locations?: Array<{ path: string; line?: number }>;
    }
  | {
      k: 'tool_call_update';
      toolCallId: string;
      status?: string;
      title?: string;
      kind?: string;
      summary?: string;
      locations?: Array<{ path: string; line?: number }>;
    }
  | { k: 'plan'; entries: Array<{ content: string; priority: string; status: string }> }
  | { k: 'notice'; text: string }
  | { k: 'permission'; request: AcpPermissionRequest }
  | { k: 'permission_resolved'; toolCallId: string; optionId: string | null }
  | { k: 'prompt_done'; stopReason: string }
  | { k: 'error'; message: string }
  | { k: 'closed'; reason: string };

export interface AcpSessionOptions {
  /** Ajan komutu + argümanlar + env (secret'lar keystore'dan gelir). */
  command: string;
  args?: string[];
  env?: Record<string, string>;
  /** Çalışma dizini (workspace kökü — ajan buraya kilitlenir). */
  cwd: string;
  /** Yerel onay modu: `manual`/`auto-read`/`auto-edit`. */
  approvalMode: ApprovalMode;
  /**
   * Komut kademesi (global ayar). `off`/`readonly` → ACP ajanının terminal
   * istekleri ve `execute` izinleri kapalı. Verilmezse `ask` (eski davranış).
   */
  commandPolicy?: CommandPolicy;
  /** Canlı kademe okuyucu (açık oturumda kademe daralınca anında etkili). */
  getCommandPolicy?: () => CommandPolicy;
  /** Oturuma verilecek MCP sunucuları (ACP spec'te zorunlu alan). */
  mcpServers?: Array<{ name: string; command: string; args: string[] }>;
  /** Test enjeksiyonu: transport yerine fake. */
  transport?: AcpTransport;
  /** Test enjeksiyonu: fs/terminal uygulayıcıları. */
  hostImpl?: AcpHostImpl;
  /** Oturum olayları (UI'a akar). */
  onEvent: (e: AcpSessionEvent) => void;
  /**
   * `manual` modda kullanıcıdan izin ister. `optionId` (kabul) veya `null`
   * (iptal) döner. Verilmezse izin isteği `cancelled` yanıtlanır.
   */
  requestPermission?: (request: AcpPermissionRequest) => Promise<string | null>;
  /** El sıkışma zaman aşımı (ms). */
  initTimeoutMs?: number;
}

export interface AcpSessionHandle {
  /** Ajanın bildirdiği oturum kimliği (`session/new` yanıtı). */
  sessionId: string;
  /** Ajan yetenekleri (`initialize` yanıtı). */
  capabilities: AcpAgentCapabilities;
  /** Ajan kimliği (`agentInfo`). */
  agentName: string;
  agentVersion: string;
  /** Kullanıcı mesajını gönderir; ajan turu bitince çözülür. */
  prompt(text: string): Promise<{ stopReason: string }>;
  /** Çalışan turu iptal eder (`session/cancel`). */
  cancel(): Promise<void>;
  /** Süreci kapatır ve host'u temizler. */
  dispose(): Promise<void>;
}

/**
 * ACP oturumu açar: transport bağlanır, `initialize` → `session/new` yapılır.
 *
 * `session/new`'den önce host bağlanır — ajan el sıkışma sırasında bile
 * `fs/read_text_file` çağırabilir.
 */
export async function openAcpSession(opts: AcpSessionOptions): Promise<AcpSessionHandle> {
  const transport = opts.transport;
  if (!transport) {
    throw new AcpError('acp: transport verilmedi (stdio transport çağıran tarafta kurulur)');
  }
  const client = new AcpClient(transport, { timeoutMs: opts.initTimeoutMs ?? 60_000 });
  // Ajanın bildirdiği oturum kimliği (`session/new` yanıtı). Host yazma
  // onayı bu değere closure ile erişir — klonlama yapma.
  let currentSessionId = '';
  const host = createAcpHost({
    root: opts.cwd,
    allowTerminal: opts.approvalMode !== 'auto-read',
    approvalMode: opts.approvalMode,
    // `manual` modda dosya yazma iznini mevcut kullanıcı kartı akışına bağla.
    approveWrite: async ({ relPath, content }) => {
      const req: AcpPermissionRequest = {
        sessionId: currentSessionId || 'session',
        toolCall: {
          toolCallId: `fs-write:${relPath}`,
          title: `Dosya yaz: ${relPath}`,
          kind: 'edit',
        },
        options: [
          { optionId: 'allow', name: 'İzin ver', kind: 'allow_once' },
          { optionId: 'reject', name: 'Reddet', kind: 'reject_once' },
        ],
      };
      // içerik karar için taşınmaz (kart başlık/yol gösterir).
      void content;
      const outcome = await resolvePermission(req, opts);
      return outcome.outcome === 'selected';
    },
    ...(opts.commandPolicy ? { commandPolicy: opts.commandPolicy } : {}),
    ...(opts.getCommandPolicy ? { getCommandPolicy: opts.getCommandPolicy } : {}),
    ...(opts.hostImpl ? { impl: opts.hostImpl } : {}),
  });
  host.attach(client);

  // Ajanın izin istekleri: `session/request_permission`.
  client.setRequestHandler('session/request_permission', async (params) => {
    const req = parsePermissionRequest(params);
    if (!req) throw new AcpError('acp: session/request_permission parametreleri bozuk', -32602);
    const outcome = await resolvePermission(req, opts);
    return outcome;
  });

  // Oturum güncellemeleri (`session/update`).
  client.onNotification('session/update', (params) => {
    const parsed = parseSessionUpdate(params);
    if (!parsed) return;
    if (currentSessionId && parsed.sessionId !== currentSessionId) return;
    emitUpdate(parsed, opts.onEvent);
  });

  client.onClose((reason) => {
    opts.onEvent({ k: 'closed', reason: reason.message });
  });

  client.start();

  // El sıkışma başarısız olursa ajan süreci ve okuma kanalı sızmasın: hatayı
  // yukarı fırlatmadan önce istemciyi/transportu kapat.
  const abortHandshake = async (e: unknown): Promise<never> => {
    await client.close().catch(() => {});
    throw e;
  };

  // El sıkışmanın tamamı (initialize + session/new + ayrıştırma) tek try
  // içinde: herhangi bir adım fırlatırsa ajan süreci/okuma kanalı sızmasın.
  let init: ReturnType<typeof parseInitializeResult>;
  let sessionId: string;
  try {
    // 1) initialize
    const initRaw = await client.request('initialize', {
      protocolVersion: ACP_PROTOCOL_VERSION,
      clientCapabilities: clientCapabilities({ terminal: true, fs: true }),
      clientInfo: { name: APP_NAME, version: APP_VERSION, title: 'MacroCode' },
    });
    init = parseInitializeResult(initRaw);
    if (init.protocolVersion !== ACP_PROTOCOL_VERSION) {
      // Farklı sürüm: uyumlu olabileceğimiz en yakın sürümü bildir ama devam et.
      opts.onEvent({
        k: 'notice',
        text: `acp: ajan protokol sürümü ${init.protocolVersion} (beklenen ${ACP_PROTOCOL_VERSION})`,
      });
    }

    // 2) session/new
    const newRaw = await client.request('session/new', {
      cwd: opts.cwd,
      mcpServers: (opts.mcpServers ?? []).map((s) => ({
        name: s.name,
        command: s.command,
        args: s.args,
      })),
    });
    sessionId = parseSessionNewResult(newRaw).sessionId;
    currentSessionId = sessionId;
  } catch (e) {
    return abortHandshake(e);
  }

  let disposed = false;
  let cancelTimer: ReturnType<typeof setTimeout> | null = null;

  return {
    sessionId,
    capabilities: init.agentCapabilities ?? {},
    agentName: init.agentInfo?.title?.trim() || init.agentInfo?.name || 'acp-agent',
    agentVersion: init.agentInfo?.version ?? '',

    async prompt(text: string): Promise<{ stopReason: string }> {
      if (disposed) throw new AcpError('acp: oturum kapalı');
      // Önceki iptalden kalan zarafet timer'ı yeni turu düşürmesin.
      if (cancelTimer) {
        clearTimeout(cancelTimer);
        cancelTimer = null;
      }
      opts.onEvent({ k: 'user_message', text });
      // ACP sözleşmesi: `session/prompt` yanıtı turun bitişidir (stopReason).
      // Ajanın `session/update` bildirimleri bu süre boyunca akar.
      try {
        // Bir ajan turu dakikalarca sürebilir (build/test) — sınırsız bekle.
        const raw = await client.request(
          'session/prompt',
          { sessionId, prompt: [{ type: 'text', text }] },
          { timeoutMs: 0 },
        );
        const { stopReason } = parsePromptResult(raw);
        opts.onEvent({ k: 'prompt_done', stopReason });
        return { stopReason };
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        opts.onEvent({ k: 'error', message });
        throw e;
      }
    },

    async cancel(): Promise<void> {
      if (disposed) return;
      try {
        await client.notify('session/cancel', { sessionId });
      } catch {
        // iptal bildirimi yazılamadıysa sessiz geç
        return;
      }
      // Ajan bildirimi yutarsa tur sonsuza kadar asılı kalmasın: bir süre
      // bekledikten sonra prompt yanıtını yerel olarak iptal et.
      if (cancelTimer) clearTimeout(cancelTimer);
      cancelTimer = setTimeout(() => {
        cancelTimer = null;
        if (!disposed) client.abortPending('session/prompt', 'acp: tur iptal edildi');
      }, CANCEL_GRACE_MS);
    },

    async dispose(): Promise<void> {
      if (disposed) return;
      disposed = true;
      if (cancelTimer) {
        clearTimeout(cancelTimer);
        cancelTimer = null;
      }
      await host.dispose().catch(() => {});
      await client.close().catch(() => {});
    },
  };
}

/** `session/update` → oturum olayı. */
function emitUpdate(
  parsed: AcpSessionUpdateNotification,
  onEvent: (e: AcpSessionEvent) => void,
): void {
  const u = parsed.update;
  switch (u.sessionUpdate) {
    case 'agent_message_chunk': {
      const delta = textOf(u.content);
      if (delta) onEvent({ k: 'agent_message', delta });
      return;
    }
    case 'agent_thought_chunk': {
      const delta = textOf(u.content);
      if (delta) onEvent({ k: 'agent_thought', delta });
      return;
    }
    case 'user_message_chunk':
      // ACP ajanı kendi transkriptini yansıtır; bizim tarafımızdan zaten
      // `user_message` olayı gönderildi — yinelenen metin yazmayalım.
      return;
    case 'tool_call': {
      const summary = toolCallContentSummary(u.content);
      onEvent({
        k: 'tool_call',
        toolCallId: u.toolCallId,
        ...(u.title ? { title: u.title } : {}),
        ...(u.kind ? { kind: u.kind } : {}),
        ...(u.status ? { status: u.status } : {}),
        ...(summary ? { summary } : {}),
        ...(u.locations ? { locations: u.locations } : {}),
      });
      return;
    }
    case 'tool_call_update': {
      const summary = toolCallContentSummary(u.content);
      onEvent({
        k: 'tool_call_update',
        toolCallId: u.toolCallId,
        ...(u.status ? { status: u.status } : {}),
        ...(u.title ? { title: u.title } : {}),
        ...(u.kind ? { kind: u.kind } : {}),
        ...(summary ? { summary } : {}),
        ...(u.locations ? { locations: u.locations } : {}),
      });
      return;
    }
    case 'plan':
      onEvent({ k: 'plan', entries: u.entries });
      return;
    case 'available_commands_update':
      // Ajanın slash komutları (opsiyonel) — şimdilik bilgi olarak geç.
      return;
    case 'current_mode_update':
      onEvent({ k: 'notice', text: `acp: mod → ${u.currentModeId}` });
      return;
    default:
      return;
  }
}

function textOf(content: unknown): string {
  if (!content || typeof content !== 'object') return '';
  const c = content as { type?: unknown; text?: unknown };
  return c.type === 'text' && typeof c.text === 'string' ? c.text : '';
}

/** Yürürlükteki komut kademesi (canlı okuyucu → sabit alan → `ask`). */
function readCommandPolicy(opts: AcpSessionOptions): CommandPolicy {
  try {
    const live = opts.getCommandPolicy?.();
    if (live) return normalizeCommandPolicy(live);
  } catch {
    // Okuyucu bozuksa güvenli varsayılan.
  }
  return normalizeCommandPolicy(opts.commandPolicy);
}

/** İzin isteğini onay moduna göre çözer. */
async function resolvePermission(
  req: AcpPermissionRequest,
  opts: AcpSessionOptions,
): Promise<AcpPermissionOutcome> {
  opts.onEvent({ k: 'permission', request: req });
  // Kademe her izin isteğinde taze okunur: açık oturumda kademe daralınca
  // ajanın komut çağrısı otomatik onaylanmaz.
  const policy = readCommandPolicy(opts);
  const auto = autoPermissionOutcome(opts.approvalMode, req, policy);
  if (auto) {
    opts.onEvent({
      k: 'permission_resolved',
      toolCallId: req.toolCall.toolCallId,
      optionId: auto.outcome === 'selected' ? auto.optionId : null,
    });
    return auto;
  }
  if (!opts.requestPermission) {
    const outcome: AcpPermissionOutcome = { outcome: 'cancelled' };
    opts.onEvent({
      k: 'permission_resolved',
      toolCallId: req.toolCall.toolCallId,
      optionId: null,
    });
    return outcome;
  }
  const optionId = await opts.requestPermission(req);
  opts.onEvent({
    k: 'permission_resolved',
    toolCallId: req.toolCall.toolCallId,
    optionId,
  });
  if (optionId === null) return { outcome: 'cancelled' };
  return { outcome: 'selected', optionId };
}

/** Kullanıcı reddettiğinde ajanın reddetme seçeneğini bulmak için yardımcı. */
export { rejectOptionId };
