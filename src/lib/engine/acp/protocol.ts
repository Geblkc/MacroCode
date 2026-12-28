/**
 * Agent Client Protocol (ACP) — protokol tipleri ve saf yardımcılar.
 *
 * ACP, bir **istemci** (editör/IDE — burada MacroCode) ile bir **ajan**
 * (harici kodlama ajanı) arasında JSON-RPC 2.0 ile kurulan çift yönlü
 * protokoldür. MacroCode istemci tarafıdır: ajan süreçlerini stdio üzerinden
 * başlatır, `session/prompt` gönderir, ajanın `session/update` bildirimlerini
 * ve izin/dosya/terminal isteklerini karşılar.
 *
 * Referans: https://agentclientprotocol.com/protocol/overview
 *
 * Bu dosya **saftır** (Rust/Tauri/React importu yok) — birim testleriyle
 * kapsanır; taşıma (transport) ve akış `client.ts` / `session.ts` içindedir.
 */

import type { CommandPolicy } from '../types';

/**
 * Varsayılan komut kademesi (`ask`). `commandPolicy.ts` burada import
 * EDİLMEZ: bu dosya saf protokol katmanıdır (i18n/core bağımlılığı çekmez).
 */
const DEFAULT_COMMAND_POLICY: CommandPolicy = 'ask';

/** Desteklenen ACP protokol sürümü (spec `PROTOCOL_VERSION`). */
export const ACP_PROTOCOL_VERSION = 1;

/** ACP çerçevesinde kullanılan JSON-RPC hata kodları. */
export const ACP_ERROR = {
  parse: -32700,
  invalidRequest: -32600,
  methodNotFound: -32601,
  invalidParams: -32602,
  internal: -32603,
  /** ACP `session/request_permission` iptali dışında, istek reddi. */
  requestCancelled: -32800,
} as const;

export class AcpError extends Error {
  code?: number;
  data?: unknown;
  constructor(message: string, code?: number, data?: unknown) {
    super(message);
    this.name = 'AcpError';
    this.code = code;
    if (data !== undefined) this.data = data;
  }
}

// ── Temel JSON-RPC zarfları ────────────────────────────────────────────────

export interface JsonRpcRequest {
  jsonrpc: '2.0';
  id: number | string;
  method: string;
  params?: unknown;
}

export interface JsonRpcNotification {
  jsonrpc: '2.0';
  method: string;
  params?: unknown;
}

export interface JsonRpcErrorObject {
  code: number;
  message: string;
  data?: unknown;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: number | string | null;
  result?: unknown;
  error?: JsonRpcErrorObject;
}

/** Gelen satırın sınıflandırılmış biçimi (`client.ts` yönlendirmesi). */
export type IncomingMessage =
  | { kind: 'response'; id: number | string; result?: unknown; error?: JsonRpcErrorObject }
  | { kind: 'request'; id: number | string; method: string; params?: unknown }
  | { kind: 'notification'; method: string; params?: unknown };

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

export function createRequest(
  id: number | string,
  method: string,
  params?: unknown,
): JsonRpcRequest {
  return { jsonrpc: '2.0', id, method, ...(params !== undefined ? { params } : {}) };
}

export function createNotification(method: string, params?: unknown): JsonRpcNotification {
  return { jsonrpc: '2.0', method, ...(params !== undefined ? { params } : {}) };
}

export function createResponse(id: number | string, result: unknown): JsonRpcResponse {
  return { jsonrpc: '2.0', id, result };
}

export function createErrorResponse(
  id: number | string | null,
  code: number,
  message: string,
  data?: unknown,
): JsonRpcResponse {
  return {
    jsonrpc: '2.0',
    id,
    error: { code, message, ...(data !== undefined ? { data } : {}) },
  };
}

/**
 * Tek JSON-RPC satırını sınıflandırır. Bozuk zarf → `null`.
 *
 * Ayrım kuralı: `method` alanı varsa **istek** (id de varsa) ya da
 * **bildirim**dir; yoksa ve `id` varsa **yanıt**tır.
 */
export function parseIncoming(text: string): IncomingMessage | null {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(v) || v.jsonrpc !== '2.0') return null;
  if (typeof v.method === 'string') {
    if ('id' in v && v.id !== undefined && v.id !== null) {
      if (typeof v.id !== 'number' && typeof v.id !== 'string') return null;
      return {
        kind: 'request',
        id: v.id,
        method: v.method,
        ...(v.params !== undefined ? { params: v.params } : {}),
      };
    }
    return {
      kind: 'notification',
      method: v.method,
      ...(v.params !== undefined ? { params: v.params } : {}),
    };
  }
  if ('id' in v) {
    if (typeof v.id !== 'number' && typeof v.id !== 'string') return null;
    return {
      kind: 'response',
      id: v.id,
      ...(v.result !== undefined ? { result: v.result } : {}),
      ...(isRecord(v.error) ? { error: v.error as unknown as JsonRpcErrorObject } : {}),
    };
  }
  return null;
}

// ── İçerik blokları ────────────────────────────────────────────────────────

export type ContentBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string }
  | { type: 'audio'; data: string; mimeType: string }
  | {
      type: 'resource_link';
      uri: string;
      name: string;
      mimeType?: string;
      description?: string;
      size?: number;
    }
  | {
      type: 'resource';
      resource: {
        uri: string;
        mimeType?: string;
        text?: string;
        blob?: string;
      };
    };

/** İçerik bloğunu görüntülenecek düz metne çevirir (bilinmeyen tipler için yer tutucu). */
export function contentBlockText(block: unknown): string {
  if (!isRecord(block)) return '';
  switch (block.type) {
    case 'text':
      return typeof block.text === 'string' ? block.text : '';
    case 'image':
      return '[image]';
    case 'audio':
      return '[audio]';
    case 'resource_link':
      return typeof block.name === 'string' && block.name
        ? `[resource_link: ${block.name}]`
        : '[resource_link]';
    case 'resource': {
      const res = isRecord(block.resource) ? block.resource : null;
      if (!res) return '[resource]';
      if (typeof res.text === 'string') return res.text;
      return typeof res.uri === 'string' ? `[resource: ${res.uri}]` : '[resource]';
    }
    default:
      return typeof block.type === 'string' ? `[${block.type}]` : '';
  }
}

/** İçerik bloğu dizisini düz metne birleştirir. */
export function contentBlocksText(blocks: unknown): string {
  if (typeof blocks === 'string') return blocks;
  if (!Array.isArray(blocks)) return '';
  return blocks
    .map(contentBlockText)
    .filter((s) => s.length > 0)
    .join('\n');
}

// ── initialize ─────────────────────────────────────────────────────────────

export interface AcpClientCapabilities {
  fs?: { readTextFile?: boolean; writeTextFile?: boolean };
  terminal?: boolean;
}

export interface AcpImplementation {
  name: string;
  version: string;
  title?: string;
}

export interface AcpInitializeParams {
  protocolVersion: number;
  clientCapabilities?: AcpClientCapabilities;
  clientInfo?: AcpImplementation;
}

export interface AcpPromptCapabilities {
  image?: boolean;
  audio?: boolean;
  embeddedContext?: boolean;
}

export interface AcpAgentCapabilities {
  loadSession?: boolean;
  promptCapabilities?: AcpPromptCapabilities;
}

export interface AcpAuthMethod {
  id: string;
  name: string;
  description?: string;
}

export interface AcpInitializeResult {
  protocolVersion: number;
  agentCapabilities?: AcpAgentCapabilities;
  authMethods?: AcpAuthMethod[];
  agentInfo?: AcpImplementation;
}

/** `initialize` sonucunu doğrular; zorunlu alanlar yoksa `AcpError` fırlatır. */
export function parseInitializeResult(result: unknown): AcpInitializeResult {
  if (!isRecord(result)) throw new AcpError('acp: initialize sonucu nesne değil');
  if (typeof result.protocolVersion !== 'number') {
    throw new AcpError('acp: initialize.protocolVersion eksik');
  }
  const out: AcpInitializeResult = { protocolVersion: result.protocolVersion };
  if (isRecord(result.agentCapabilities)) {
    const cap = result.agentCapabilities;
    out.agentCapabilities = {
      ...(cap.loadSession === true ? { loadSession: true } : {}),
      ...(isRecord(cap.promptCapabilities)
        ? {
            promptCapabilities: {
              ...(cap.promptCapabilities.image === true ? { image: true } : {}),
              ...(cap.promptCapabilities.audio === true ? { audio: true } : {}),
              ...(cap.promptCapabilities.embeddedContext === true ? { embeddedContext: true } : {}),
            },
          }
        : {}),
    };
  }
  if (Array.isArray(result.authMethods)) {
    out.authMethods = result.authMethods
      .filter(isRecord)
      .filter((m) => typeof m.id === 'string' && typeof m.name === 'string')
      .map((m) => ({
        id: m.id as string,
        name: m.name as string,
        ...(typeof m.description === 'string' ? { description: m.description } : {}),
      }));
  }
  if (isRecord(result.agentInfo)) {
    const info = result.agentInfo;
    out.agentInfo = {
      name: typeof info.name === 'string' ? info.name : 'bilinmiyor',
      version: typeof info.version === 'string' ? info.version : '',
      ...(typeof info.title === 'string' ? { title: info.title } : {}),
    };
  }
  return out;
}

/** İstemcinin ilan ettiği yetenekler (host.ts'in sağladıklarıyla eşleşir). */
export function clientCapabilities(opts?: {
  terminal?: boolean;
  fs?: boolean;
}): AcpClientCapabilities {
  const fsOn = opts?.fs !== false;
  const terminalOn = opts?.terminal !== false;
  return {
    ...(fsOn ? { fs: { readTextFile: true, writeTextFile: true } } : {}),
    ...(terminalOn ? { terminal: true } : {}),
  };
}

// ── session/new · session/load · session/prompt ────────────────────────────

export interface AcpMcpServerStdio {
  name: string;
  command: string;
  args: string[];
  env?: Array<{ name: string; value: string }>;
}

export interface AcpSessionNewParams {
  /** Mutlak çalışma dizini (ajan sürecinin kökü). */
  cwd: string;
  /** Oturuma verilecek MCP sunucuları (spec gereği zorunlu alan; boş olabilir). */
  mcpServers: AcpMcpServerStdio[];
}

export function parseSessionNewResult(result: unknown): { sessionId: string } {
  if (!isRecord(result) || typeof result.sessionId !== 'string' || !result.sessionId) {
    throw new AcpError('acp: session/new.sessionId eksik');
  }
  return { sessionId: result.sessionId };
}

export type AcpStopReason =
  'end_turn' | 'max_tokens' | 'max_turn_requests' | 'refusal' | 'cancelled' | (string & {});

export function parsePromptResult(result: unknown): { stopReason: AcpStopReason } {
  if (!isRecord(result) || typeof result.stopReason !== 'string') {
    throw new AcpError('acp: session/prompt.stopReason eksik');
  }
  return { stopReason: result.stopReason as AcpStopReason };
}

// ── session/update (ajan → istemci bildirimi) ──────────────────────────────

export type AcpToolKind =
  | 'read'
  | 'edit'
  | 'delete'
  | 'move'
  | 'search'
  | 'execute'
  | 'think'
  | 'fetch'
  | 'other'
  | (string & {});

export type AcpToolCallStatus = 'pending' | 'in_progress' | 'completed' | 'failed' | (string & {});

export interface AcpToolCallLocation {
  path: string;
  line?: number;
}

export interface AcpPlanEntry {
  content: string;
  priority: 'high' | 'medium' | 'low' | (string & {});
  status: 'pending' | 'in_progress' | 'completed' | (string & {});
}

export type AcpSessionUpdate =
  | { sessionUpdate: 'user_message_chunk'; content: ContentBlock }
  | { sessionUpdate: 'agent_message_chunk'; content: ContentBlock }
  | { sessionUpdate: 'agent_thought_chunk'; content: ContentBlock }
  | {
      sessionUpdate: 'tool_call';
      toolCallId: string;
      title?: string;
      kind?: AcpToolKind;
      status?: AcpToolCallStatus;
      content?: unknown;
      locations?: AcpToolCallLocation[];
      rawInput?: unknown;
      rawOutput?: unknown;
    }
  | {
      sessionUpdate: 'tool_call_update';
      toolCallId: string;
      status?: AcpToolCallStatus;
      title?: string;
      kind?: AcpToolKind;
      content?: unknown;
      locations?: AcpToolCallLocation[];
      rawInput?: unknown;
      rawOutput?: unknown;
    }
  | { sessionUpdate: 'plan'; entries: AcpPlanEntry[] }
  | { sessionUpdate: 'available_commands_update'; availableCommands: unknown[] }
  | { sessionUpdate: 'current_mode_update'; currentModeId: string };

export interface AcpSessionUpdateNotification {
  sessionId: string;
  update: AcpSessionUpdate;
}

/** `session/update` parametrelerini doğrular; bozuksa `null`. */
export function parseSessionUpdate(params: unknown): AcpSessionUpdateNotification | null {
  if (!isRecord(params)) return null;
  if (typeof params.sessionId !== 'string' || !params.sessionId) return null;
  if (!isRecord(params.update) || typeof params.update.sessionUpdate !== 'string') return null;
  const u = params.update;
  const common = { sessionId: params.sessionId };
  switch (u.sessionUpdate) {
    case 'user_message_chunk':
    case 'agent_message_chunk':
    case 'agent_thought_chunk':
      return {
        ...common,
        update: {
          sessionUpdate: u.sessionUpdate,
          content: (isRecord(u.content) ? u.content : { type: 'text', text: '' }) as ContentBlock,
        } as AcpSessionUpdate,
      };
    case 'tool_call': {
      if (typeof u.toolCallId !== 'string' || !u.toolCallId) return null;
      return {
        ...common,
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: u.toolCallId,
          ...(typeof u.title === 'string' ? { title: u.title } : {}),
          ...(typeof u.kind === 'string' ? { kind: u.kind } : {}),
          ...(typeof u.status === 'string' ? { status: u.status } : {}),
          ...(u.content !== undefined ? { content: u.content } : {}),
          ...(Array.isArray(u.locations) ? { locations: parseLocations(u.locations) } : {}),
          ...(u.rawInput !== undefined ? { rawInput: u.rawInput } : {}),
          ...(u.rawOutput !== undefined ? { rawOutput: u.rawOutput } : {}),
        },
      };
    }
    case 'tool_call_update': {
      if (typeof u.toolCallId !== 'string' || !u.toolCallId) return null;
      return {
        ...common,
        update: {
          sessionUpdate: 'tool_call_update',
          toolCallId: u.toolCallId,
          ...(typeof u.status === 'string' ? { status: u.status } : {}),
          ...(typeof u.title === 'string' ? { title: u.title } : {}),
          ...(typeof u.kind === 'string' ? { kind: u.kind } : {}),
          ...(u.content !== undefined ? { content: u.content } : {}),
          ...(Array.isArray(u.locations) ? { locations: parseLocations(u.locations) } : {}),
          ...(u.rawInput !== undefined ? { rawInput: u.rawInput } : {}),
          ...(u.rawOutput !== undefined ? { rawOutput: u.rawOutput } : {}),
        },
      };
    }
    case 'plan':
      return {
        ...common,
        update: {
          sessionUpdate: 'plan',
          entries: (Array.isArray(u.entries) ? u.entries : []).filter(isRecord).map((e) => ({
            content: typeof e.content === 'string' ? e.content : '',
            priority: typeof e.priority === 'string' ? e.priority : 'medium',
            status: typeof e.status === 'string' ? e.status : 'pending',
          })),
        },
      };
    case 'available_commands_update':
      return {
        ...common,
        update: {
          sessionUpdate: 'available_commands_update',
          availableCommands: Array.isArray(u.availableCommands) ? u.availableCommands : [],
        },
      };
    case 'current_mode_update':
      return {
        ...common,
        update: {
          sessionUpdate: 'current_mode_update',
          currentModeId: typeof u.currentModeId === 'string' ? u.currentModeId : '',
        },
      };
    default:
      // Bilinmeyen (gelecek sürüm) güncellemeleri sessizce yoksayılmaz; çağıran
      // `sessionUpdate` ile teşhis edebilsin diye ham tip korunur.
      return {
        ...common,
        update: { sessionUpdate: u.sessionUpdate } as AcpSessionUpdate,
      };
  }
}

function parseLocations(raw: unknown[]): AcpToolCallLocation[] {
  return raw
    .filter(isRecord)
    .filter((l) => typeof l.path === 'string')
    .map((l) => ({
      path: l.path as string,
      ...(typeof l.line === 'number' ? { line: l.line } : {}),
    }));
}

/** `tool_call` içeriğinden (content dizisi) düz metin özeti çıkarır. */
export function toolCallContentSummary(content: unknown): string {
  if (!Array.isArray(content)) return '';
  const parts: string[] = [];
  for (const item of content) {
    if (!isRecord(item)) continue;
    if (item.type === 'content' && isRecord(item.content)) {
      const txt = contentBlockText(item.content);
      if (txt) parts.push(txt);
    } else if (item.type === 'diff') {
      const path = typeof item.path === 'string' ? item.path : '';
      const oldText = typeof item.oldText === 'string' ? item.oldText : '';
      const newText = typeof item.newText === 'string' ? item.newText : '';
      parts.push(`[diff ${path}]\n- ${oldText}\n+ ${newText}`.trim());
    } else if (item.type === 'terminal') {
      const id = typeof item.terminalId === 'string' ? item.terminalId : '';
      parts.push(`[terminal ${id}]`);
    }
  }
  return parts.join('\n');
}

// ── session/request_permission (ajan → istemci isteği) ─────────────────────

export type AcpPermissionKind =
  'allow_once' | 'allow_always' | 'reject_once' | 'reject_always' | (string & {});

export interface AcpPermissionOption {
  optionId: string;
  name: string;
  kind: AcpPermissionKind;
}

export interface AcpPermissionRequest {
  sessionId: string;
  toolCall: {
    toolCallId: string;
    title?: string;
    kind?: string;
    status?: string;
    content?: unknown;
    rawInput?: unknown;
  };
  options: AcpPermissionOption[];
}

export function parsePermissionRequest(params: unknown): AcpPermissionRequest | null {
  if (!isRecord(params)) return null;
  if (typeof params.sessionId !== 'string' || !params.sessionId) return null;
  const tc = isRecord(params.toolCall) ? params.toolCall : {};
  if (typeof tc.toolCallId !== 'string' || !tc.toolCallId) return null;
  const options = (Array.isArray(params.options) ? params.options : [])
    .filter(isRecord)
    .filter((o) => typeof o.optionId === 'string' && typeof o.kind === 'string')
    .map((o) => ({
      optionId: o.optionId as string,
      name: typeof o.name === 'string' ? o.name : (o.optionId as string),
      kind: o.kind as AcpPermissionKind,
    }));
  return {
    sessionId: params.sessionId,
    toolCall: {
      toolCallId: tc.toolCallId,
      ...(typeof tc.title === 'string' ? { title: tc.title } : {}),
      ...(typeof tc.kind === 'string' ? { kind: tc.kind } : {}),
      ...(typeof tc.status === 'string' ? { status: tc.status } : {}),
      ...(tc.content !== undefined ? { content: tc.content } : {}),
      ...(tc.rawInput !== undefined ? { rawInput: tc.rawInput } : {}),
    },
    options,
  };
}

/** `session/request_permission` yanıtı: seçilen seçenek ya da iptal. */
export type AcpPermissionOutcome =
  { outcome: 'selected'; optionId: string } | { outcome: 'cancelled' };

/**
 * Komut kademesi ACP ajanının `execute` (komut çalıştırma) çağrısına izin
 * veriyor mu?
 *
 * `off` → kill-switch; `readonly` → ACP `tool_call` yalnızca `kind` verir,
 * güvenli inceleme ayrımı yapılamaz → komut kapalı. Diğer kademelerde izin
 * akışı değişmez (kullanıcı kartı sorulur).
 */
export function commandPolicyAutoAllowsExec(policy: CommandPolicy): boolean {
  return policy !== 'off' && policy !== 'readonly';
}

/**
 * Ajandan gelen izin isteğini **yerel onay politikasına** çevirir.
 *
 * MacroCode'ta onay modu `manual`/`auto-read`/`auto-edit`tir. ACP ajanı kendi
 * araçlarını çalıştırdığı için biz `kind` alanına bakarız:
 *  - `allow_always` / `allow_once` → onay
 *  - `reject_always` / `reject_once` → ret
 * Onay modu `auto-read` ise yalnızca salt-okunur çağrılar otomatik onaylanır;
 * `auto-edit` ise tüm `allow_*` seçenekleri otomatik onaylanır.
 * Komut kademesi `full-access` ise (açık `auto-read` modu hariç) `manual`
 * modda bile tüm `allow_*` istekleri — komut ve dosya yazmaları dahil —
 * onaysız kabul edilir.
 */
export function autoPermissionOutcome(
  mode: 'manual' | 'auto-read' | 'auto-edit',
  request: AcpPermissionRequest,
  commandPolicy: CommandPolicy = DEFAULT_COMMAND_POLICY,
): AcpPermissionOutcome | null {
  const fullAccess = commandPolicy === 'full-access' && mode !== 'auto-read';
  if (mode === 'manual' && !fullAccess) return null;
  const readOnly = request.toolCall.kind === 'read' || request.toolCall.kind === 'search';
  if (mode === 'auto-read' && !readOnly) return null;
  // Komut kademesi: `off`/`readonly` → ajanın komut çalıştıran (`execute`)
  // çağrıları otomatik onaylanmaz. `readonly`'de güvenli inceleme ayrımı
  // yapamayız (ACP tool_call yalnızca `kind` verir) → komut kapalı sayılır.
  if (request.toolCall.kind === 'execute' && !commandPolicyAutoAllowsExec(commandPolicy)) {
    return { outcome: 'cancelled' };
  }
  const allow = request.options.find((o) => o.kind === 'allow_once' || o.kind === 'allow_always');
  if (allow) return { outcome: 'selected', optionId: allow.optionId };
  return { outcome: 'cancelled' };
}

/** Reddetme seçeneğini bulur (kullanıcı ret verdiğinde). */
export function rejectOptionId(request: AcpPermissionRequest): string | null {
  const opt = request.options.find((o) => o.kind === 'reject_once' || o.kind === 'reject_always');
  return opt?.optionId ?? null;
}

// ── fs/* (ajan → istemci istekleri) ────────────────────────────────────────

export interface AcpReadTextFileParams {
  sessionId: string;
  path: string;
  line?: number;
  limit?: number;
}

export interface AcpWriteTextFileParams {
  sessionId: string;
  path: string;
  content: string;
}

export function parseReadTextFileParams(params: unknown): AcpReadTextFileParams | null {
  if (!isRecord(params)) return null;
  if (typeof params.sessionId !== 'string' || typeof params.path !== 'string') return null;
  if (!params.path) return null;
  return {
    sessionId: params.sessionId,
    path: params.path,
    ...(typeof params.line === 'number' ? { line: params.line } : {}),
    ...(typeof params.limit === 'number' ? { limit: params.limit } : {}),
  };
}

export function parseWriteTextFileParams(params: unknown): AcpWriteTextFileParams | null {
  if (!isRecord(params)) return null;
  if (typeof params.sessionId !== 'string' || typeof params.path !== 'string') return null;
  if (typeof params.content !== 'string') return null;
  return { sessionId: params.sessionId, path: params.path, content: params.content };
}

// ── terminal/* (ajan → istemci istekleri) ──────────────────────────────────

export interface AcpTerminalCreateParams {
  sessionId: string;
  command: string;
  args: string[];
  cwd?: string;
  env?: Array<{ name: string; value: string }>;
  outputByteLimit?: number;
}

export function parseTerminalCreateParams(params: unknown): AcpTerminalCreateParams | null {
  if (!isRecord(params)) return null;
  if (typeof params.sessionId !== 'string' || typeof params.command !== 'string') return null;
  const args = Array.isArray(params.args)
    ? params.args.filter((a): a is string => typeof a === 'string')
    : [];
  const env = Array.isArray(params.env)
    ? params.env
        .filter(isRecord)
        .filter((e) => typeof e.name === 'string' && typeof e.value === 'string')
        .map((e) => ({ name: e.name as string, value: e.value as string }))
    : undefined;
  return {
    sessionId: params.sessionId,
    command: params.command,
    args,
    ...(typeof params.cwd === 'string' ? { cwd: params.cwd } : {}),
    ...(env ? { env } : {}),
    ...(typeof params.outputByteLimit === 'number'
      ? { outputByteLimit: params.outputByteLimit }
      : {}),
  };
}

export interface AcpTerminalExitStatus {
  exitCode?: number;
  signal?: string;
}

export interface AcpTerminalOutput {
  output: string;
  truncated: boolean;
  exitStatus?: AcpTerminalExitStatus;
}

export function parseTerminalOutput(result: unknown): AcpTerminalOutput {
  if (!isRecord(result)) return { output: '', truncated: false };
  const status = isRecord(result.exitStatus) ? result.exitStatus : null;
  return {
    output: typeof result.output === 'string' ? result.output : '',
    truncated: result.truncated === true,
    ...(status
      ? {
          exitStatus: {
            ...(typeof status.exitCode === 'number' ? { exitCode: status.exitCode } : {}),
            ...(typeof status.signal === 'string' ? { signal: status.signal } : {}),
          },
        }
      : {}),
  };
}

/** Ajanın `terminal/wait_for_exit` yanıtı. */
export function parseExitStatus(result: unknown): AcpTerminalExitStatus {
  if (!isRecord(result)) return {};
  return {
    ...(typeof result.exitCode === 'number' ? { exitCode: result.exitCode } : {}),
    ...(typeof result.signal === 'string' ? { signal: result.signal } : {}),
  };
}

// ── Oturum kimliği / adlandırma ────────────────────────────────────────────

/** Ajan slug'ı keystore kuralı (`custom_<id>`, ≤48 karakter) ile uyumlu üret. */
export function makeAcpAgentId(name: string): string {
  const map: Record<string, string> = {
    Ş: 's',
    ş: 's',
    Ğ: 'g',
    ğ: 'g',
    Ü: 'u',
    ü: 'u',
    Ö: 'o',
    ö: 'o',
    Ç: 'c',
    ç: 'c',
    I: 'i',
    ı: 'i',
    İ: 'i',
  };
  const ascii = name
    .trim()
    .split('')
    .map((ch) => map[ch] ?? ch)
    .join('');
  // Keystore kuralı: `custom_<id>` ≤ 48 karakter → id ≤ 41, `acp_` öneki 4
  // karakter olduğundan slug en fazla 37 (kenar durumlarda 32 güvenli pay).
  const slug = ascii
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return `acp_${slug || 'agent'}`;
}

/** Keystore'da env blob'unun saklanacağı anahtar (`custom_acp_<slug>`). */
export function acpEnvKey(id: string): string {
  return `custom_${id}`;
}
