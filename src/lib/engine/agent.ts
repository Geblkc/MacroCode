/**
 * Faz F — Agent loop.
 * UI'dan bağımsız: provider stream + tool koşucular enjekte edilebilir (test için).
 */
import { getProvider } from '../providers';
import { costForTokens } from '../pricing';
import { appendAudit } from '../db';
import type { ChatItem, StreamChunk } from '../providers/common';
import {
  isNetworkError,
  mergeUsage,
  NetworkStreamError,
  sumUsage,
  withRetry,
} from '../providers/common';
import type { RetryInfo, TokenUsage } from '../providers/common';
import type {
  AgentMode,
  Message,
  Model,
  ModelParams,
  ModelPrice,
  Provider,
  ThinkingBudgets,
  ThinkingLevel,
} from '../../types';
import { CORE_TOOLS, strArg, teamToolsFor } from './toolspec';
import { filterToolsForMode, getDisallowedToolsForMode, isToolDisallowed } from './agentModes';
import type {
  AgentEvent,
  ApprovalMode,
  CommandPolicy,
  ToolCall,
  ToolDefinition,
  UsageLike,
} from './types';
import { decideTool } from './policy';
import { DEFAULT_COMMAND_POLICY, isCommandTool } from './commandPolicy';
import { t } from '../i18n/core';
import { logWarn, redact } from '../logger';
import { hydrateImageItems } from '../imageDepot';
import { runFsTool } from './tools/fs';
import { runLspTool } from './tools/lsp';
import {
  applyPendingPatch,
  listPending,
  toolEditFile,
  toolProposePatch,
  undoLastPatch,
} from './tools/patch';
import { toolWriteFile } from './tools/write';
import { toolCreateSnapshot } from './tools/snapshot';
import { applyTodoAction, countPlanSteps, deriveTodoState, planStepIds } from './tools/todo';
import type { TodoState } from './tools/todo';
import { runMcpTool } from './mcp/pool';
import { runSubagent } from './subagent';
import { executeDelegation, executeMergeWorker, type TeamDeps } from './team';
import { executeTeamTask, type TeamTaskContext } from './teamTasks';
import { usageTokens, type TeamBudgetTracker } from './teamBudget';
import { acquireWriteLock, fileWriteScope, writeLockScope } from './writeLock';
import { toolExec } from './tools/shell';
import { prepareToolOutput, type ToolOutputStore } from './toolOutput';
import { WRITE_SCOPE_ERROR_CODE, writeScopeViolation } from './writeScope';

/**
 * Adım bütçesi bir araç turuyla tükendiğinde modele verilen kapanış yönergesi.
 * Model-önü metin olduğu için İngilizce (toolspec politikasıyla aynı kural).
 */
const FINAL_ANSWER_PROMPT =
  '[SYSTEM] Step budget reached. Do not call any more tools. Using only the information ' +
  'already gathered, write your final answer to the user now.';

/**
 * Aynı turda birden fazla gelince paralel koşulabilen salt-okunur araçlar.
 *
 * Plan/ask modlarında keşif çoğunlukla bu araçlarla yapılır; sıralı await
 * yerine `Promise.all` ile çalıştırıp sonuçları **çağrı sırasında** yazarak
 * provider protokolü (tool_use ↔ tool_result) korunur. `exec_readonly`
 * canlı çıktı akışı nedeniyle bu listede değildir.
 */
export const PARALLEL_READ_TOOLS: ReadonlySet<string> = new Set([
  'read_file',
  'read_files',
  'list_dir',
  'grep',
  'glob',
  'lsp_diagnostics',
  'lsp_definition',
  'lsp_references',
  'lsp_hover',
]);

export interface AgentHistoryItem {
  role: string;
  content: string;
  /** Mesajın zaman damgası (compaction hafızası: yeni mesajları ayırmak için). */
  ts?: number;
  /** Kaynak mesajın id'si (yinelenen mesaj denetimi için). */
  id?: string;
  images?: string[];
  toolCalls?: ToolCall[];
  toolCallId?: string;
  toolName?: string;
  isError?: boolean;
  /** Faz 4: imzalı thinking blokları (Anthropic geri gönderimi için). */
  thinking?: Array<{ thinking: string; signature: string }>;
}

export interface AgentDeps {
  provider: Provider;
  apiKey: string;
  model: string;
  systemPrompt?: string;
  workspaceRoot: string;
  /** Özel taban URL (proxy) — sağlayıcı isteğine aynen geçirilir. */
  baseUrl?: string;
  /**
   * Sağlayıcı uygulaması doğrudan (ör. özel uç / CLI ProviderTarget). Verilirse
   * `getProvider(deps.provider)` yerine bu kullanılır; `baseUrl` yine geçirilir.
   */
  streamProvider?: { stream: (cfg: import('../providers/common').ProviderConfig) => Promise<void> };
  /** CLI/env/config açık bağlam penceresi (compaction ve limitler için). */
  contextWindow?: number;
  /** CLI/env/config açık azami çıktı token'ı. */
  maxOutputTokens?: number;
  /**
   * Faz 3 (çok-köklü çalışma) — MCP havuzunda bu koşunun bağlamını seçen kök.
   * Verilmezse `workspaceRoot` kullanılır. Worker'lar worktree'de yazsa bile
   * MCP bağlamı ana kökten (kullanıcının yapılandırdığı workspace) okunur.
   */
  mcpRoot?: string;
  approvalMode?: ApprovalMode;
  /** Adım üst sınırı. `0` (varsayılan) = sınırsız; pozitif değer = güvenlik sönümü. */
  maxSteps?: number;
  signal?: AbortSignal;
  params?: ModelParams;
  /** Kanonik düşünme düzeyi (modele göre kırpılmış). */
  thinkingLevel?: ThinkingLevel;
  /** Seviye başına token bütçeleri (bütçe tabanlı modeller). */
  thinkingBudgets?: ThinkingBudgets;
  /** İş 3: registry + özel modeller — maxOutput/capability kararları buradan. */
  registry?: Model[];
  onEvent: (e: AgentEvent) => void;
  /** Test enjeksiyonu: provider stream yerine geçer. */
  streamImpl?: (cfg: {
    messages: ChatItem[];
    tools: typeof CORE_TOOLS;
    onChunk: (c: StreamChunk) => void;
    signal?: AbortSignal;
  }) => Promise<void>;
  /** Test enjeksiyonu: fs/shell koşucuları. */
  runToolImpl?: (call: ToolCall) => Promise<string>;
  /** Faz 5: çekirdek setine eklenen araçlar (MCP registry). */
  extraTools?: ToolDefinition[];
  /** Agent modu: build | plan | ask (araç erişimini ve yönergeleri etkiler). */
  agentMode?: AgentMode;
  /**
   * Faz 1: takım delegasyonu. Yalnızca koordinatörde doldurulur; worker'larda
   * boştur (özyineleme yok). Doluysa modele `delegate` aracı sunulur.
   */
  team?: TeamDeps;
  /** P1: paylaşılan takım görev panosu bağlamı (lead-only). */
  teamTasks?: TeamTaskContext;
  /** P1: takım bütçe tavanı sayacı (lead + worker'lar paylaşır). */
  budget?: TeamBudgetTracker;
  /** Bütçe maliyet hesabı için bu modelin fiyatı (yoksa maliyet 0 sayılır). */
  price?: ModelPrice;
  /** Takım etiketi: mesajları hangi ajanın ürettiğini izlemek için. */
  agentId?: string;
  agentName?: string;
  runId?: string;
  /** Faz 2: yazma kilidinin bekleyeceği oturum kimliği (UI etiketi için). */
  sessionId?: string;
  /**
   * A2: bu ajanın yazma kapsamı (workspace-göreli yollar). Boş/`undefined` =
   * kökün tamamı. Kapsam dışı yazma çağrısı `decideTool`'dan sonra, aracın
   * **çalıştırılmasından önce** reddedilir — onayla da geçmez.
   */
  writePaths?: string[];
  /**
   * Modele sunulacak araç setini belirleyen mod (varsayılan: `agentMode`).
   *
   * Alt-agent için gereklidir: koordinatör Build modunda olsa da alt-agent
   * salt-okunurdur → araç şeması `plan` filtresinden geçer. Böylece prompt
   * ("yazamazsın") ile gerçekten sunulan araçlar tutarlı olur; model
   * görünmeyen araçları çağırıp `tool_disallowed` ile boşa adım harcamaz.
   */
  toolsMode?: AgentMode;
  /** Faz 5b: bu listedeki araçlar çalıştırılmaz (salt-okunur alt-agent). */
  disallowTools?: string[];
  /**
   * Görev listesi tohumu: compaction/kesme yüzünden `msgs` içinde görünmeyen
   * eski `plan`/`todo` çağrılarından türetilmiş durum.
   *
   * `todo` aracı çalışma anında durumu `msgs`'ten türetir; compaction eski
   * çağrıları düşürdüğünde liste kaybolur ve model `todo complete plan-3`
   * dediğinde "todo bulunamadı" alıyordu. `useAgent` oturumun **tamamından**
   * türettiği durumu buraya verir → liste oturum boyunca kalıcı.
   */
  todoSeed?: TodoState; /** Faz 5b: alt-agent bütçesi için özel modeller (verilmezse registry). */
  customModels?: import('../../types').CustomModel[];
  /** Faz 6: kullanıcı allowlist uzantısı (parseCustomAllowList çıktısı). */
  extraAllow?: Record<string, string[][]>;
  /**
   * Komut çalıştırma kademesi (global ayar). Yalnızca `exec` /
   * `exec_readonly` dallarını **daraltır**; sert kilitler (rm, komut-çalıştıran
   * flag'ler, dosya/cwd jail'i) her kademede aynen geçerlidir.
   */
  commandPolicy?: CommandPolicy;
  /**
   * Canlı kademe okuyucu. Verilirse `commandPolicy` alanını ezer ve **her
   * kararda** yeniden okunur: kullanıcı koşan tur sırasında kademeyi `off`'a
   * çektiğinde bir sonraki araç çağrısı (ve bekleyen onayın çözümü) anında
   * engellenir — restart gerekmez.
   */
  getCommandPolicy?: () => CommandPolicy;
  /** P0.2: exec için ayarlardan gelen genel timeout üst sınırı (ms). */
  execTimeoutMs?: number;
  /** Test/alternatif runtime için artifact yazıcısı; production'da Tauri backend kullanılır. */
  outputStore?: ToolOutputStore;
  /** Retry başlamadan önce UI'a bildirilir (429/5xx geri sayımı). */
  /** Retry başladığında bilgi, yeniden bağlanıp veri gelince `null`. */
  onRetry?: (info: RetryInfo | null) => void;
  /**
   * Akış ortası ağ hatasında güvenli retry için deneme başlangıcı anlık görüntüsü.
   * UI tarafı store'a yazılmış deltaları geri alır; motor kendi yerel birikimini
   * geri alır. Verilmezse retry yalnızca hiç çıktı yokken yapılır (eski davranış).
   */
  onAttemptStart?: () => unknown;
  /** `onAttemptStart` ile alınan görüntüyü geri yükler. */
  onAttemptRollback?: (snapshot: unknown) => void;
  /** Faz 6: doluysa her tool kararı audit_log'a yazılır (masaüstü SQLite). */
  auditSessionId?: string;
  /**
   * Alternatif denetim yazıcısı (runtime.audit). Verilirse `auditSessionId`
   * yerine bu kullanılır — headless CLI'da SQLite'a dokunulmaz.
   */
  audit?: (entry: {
    sessionId: string;
    tool: string;
    argsPreview: string;
    decision: string;
    result: string;
  }) => void | Promise<void>;
  /**
   * Faz 11: prompt cache — agent döngüsünde en büyük maliyet kalemi budur
   * (sistem prompt'u + geçmiş her turda yeniden gönderilir).
   */
  cachePrompts?: boolean;
  /** Oturuma bağlı önbellek anahtarı (OpenAI-uyumlu sağlayıcılar). */
  promptCacheKey?: string;
  /**
   * Faz 8 L1: alt-agent'ın kendi compaction'ı için özetleyici.
   * Verilmezse alt-agent geçmişi kısaltılmadan (özetleme yapılmadan) çalışır.
   */
  summarize?: (transcript: string) => Promise<string>;
}

/**
 * Oturum mesajlarından provider'a gönderilecek agent geçmişini kurar (saf fonksiyon).
 *
 * Faz 7 denetimi: bu kurucu `useAgent` içinde gömülüydü ve **kullanıcı mesajı
 * hem geçmişte hem de `historyWithUser` ile ikinci kez ekleniyordu** → provider
 * isteğinde aynı mesaj iki kez görünüyordu. Artık geçmiş **bir kez** kurulur.
 *
 * - Boş içerikli mesajlar (ör. boş assistant placeholder) atlanır.
 * - Kesmede kopan tool çifti geriye taranarak tamamlanır.
 * - `ts` ve `id` taşınır (compaction hafızası + yinelenen mesaj denetimi).
 */
export const AGENT_HISTORY_MAX_MESSAGES = 200;

/**
 * Ajan etiketi karşılaştırması: `lead` ve etiketsiz (eski kayıt) aynı gruptadır.
 * Worker mesajları (`agentId` = profil kimliği) koordinatörün geçmişine girmez;
 * koordinatör worker'ları yalnızca kompakt `[delegation report]` üzerinden görür.
 */
function historyAgentKey(id: string | undefined): string {
  return !id || id === 'lead' ? 'lead' : id;
}

export function buildAgentHistory(
  messages: Message[],
  excludeAssistantId: string,
  opts: { agentId?: string } = {},
): AgentHistoryItem[] {
  const agent = historyAgentKey(opts.agentId);
  const all = messages.filter(
    (m) =>
      m.id !== excludeAssistantId &&
      historyAgentKey(m.agentId) === agent &&
      (m.content.length > 0 || (m.images?.length ?? 0) > 0 || (m.toolCalls?.length ?? 0) > 0),
  );
  // Kesme + tool çifti kopmaması için geriye tarama.
  let sliced = all.slice(-AGENT_HISTORY_MAX_MESSAGES);
  if (sliced.length > 0 && all.length > sliced.length) {
    const first = sliced[0];
    if (first.role === 'system' && first.toolCallId) {
      const idx = all.findIndex((m) => m.id === first.id);
      if (idx > 0) {
        const prev = all[idx - 1];
        if (prev.role === 'assistant' && prev.toolCalls?.some((c) => c.id === first.toolCallId)) {
          sliced = [prev, ...sliced];
        }
      }
    }
  }
  return sliced.map((m) => ({
    role: m.role === 'system' && m.toolCallId ? 'tool' : m.role,
    content: m.content,
    ts: m.timestamp,
    id: m.id,
    ...(m.images && m.images.length > 0 ? { images: [...m.images] } : {}),
    ...(m.toolCalls?.length ? { toolCalls: m.toolCalls.map((c) => ({ ...c })) } : {}),
    ...(m.thinking?.length ? { thinking: m.thinking.map((t) => ({ ...t })) } : {}),
    ...(m.toolCallId ? { toolCallId: m.toolCallId, toolName: m.toolName } : {}),
    ...(m.isError !== undefined ? { isError: m.isError } : {}),
  }));
}

export function toProviderMessages(history: AgentHistoryItem[]): ChatItem[] {
  // C.6: yarım tool çiftleri provider 400 üretir — eşleşmeyeni temizle.
  const callIds = new Set<string>();
  const resultIds = new Set<string>();
  for (const m of history) {
    if (m.toolCalls) for (const c of m.toolCalls) callIds.add(c.id);
    if (m.role === 'tool' && m.toolCallId) resultIds.add(m.toolCallId);
  }
  const out: ChatItem[] = [];
  for (const m of history) {
    const hasText = m.content.trim().length > 0;
    const hasImages = (m.images?.length ?? 0) > 0;
    const hasCalls = (m.toolCalls?.length ?? 0) > 0;
    const hasThinking = (m.thinking?.length ?? 0) > 0;
    if (!hasText && !hasImages && !hasCalls && !hasThinking && m.role !== 'tool') continue;
    if (m.role === 'assistant' && m.toolCalls && m.toolCalls.length > 0) {
      const matched = m.toolCalls.filter((c) => resultIds.has(c.id));
      if (matched.length === 0) {
        // Sonuçsuz çağrı (eski/kayıp veya henüz resolve edilmemiş pending):
        // provider 400 üretmemesi için tool listesini düşür, metin varsa koru.
        if (!hasText && !hasImages) continue;
        out.push({
          role: m.role,
          content: m.content,
          ...(hasImages ? { images: [...m.images!] } : {}),
          ...(m.thinking?.length ? { thinking: [...m.thinking] } : {}),
        });
        continue;
      }
      out.push({
        role: m.role,
        content: m.content,
        ...(hasImages ? { images: [...m.images!] } : {}),
        toolCalls: [...matched],
        ...(m.thinking?.length ? { thinking: [...m.thinking] } : {}),
        ...(m.toolCallId ? { toolCallId: m.toolCallId } : {}),
        ...(m.toolName ? { toolName: m.toolName } : {}),
        ...(m.isError !== undefined ? { isError: m.isError } : {}),
      });
      continue;
    }
    if (m.role === 'tool') {
      if (m.toolCallId && !callIds.has(m.toolCallId)) {
        // Eşleşmeyen tool sonucu → user mesajına çevir (C.6).
        // Not: modele giden metin — İngilizce (toolspec ile aynı politika).
        out.push({ role: 'user', content: `[tool result] ${m.content}` });
        continue;
      }
    }
    out.push({
      role: m.role,
      content: m.content,
      ...(m.images && m.images.length > 0 ? { images: [...m.images] } : {}),
      ...(m.toolCalls && m.toolCalls.length > 0 ? { toolCalls: [...m.toolCalls] } : {}),
      ...(m.thinking && m.thinking.length > 0 ? { thinking: [...m.thinking] } : {}),
      ...(m.toolCallId ? { toolCallId: m.toolCallId } : {}),
      ...(m.toolName ? { toolName: boundedToolName(m.toolName) } : {}),
      ...(m.isError !== undefined ? { isError: m.isError } : {}),
    });
  }
  return out;
}

async function defaultRunTool(
  root: string,
  mode: ApprovalMode,
  call: ToolCall,
  history: AgentHistoryItem[] = [],
  opts?: {
    /** Y2 (Faz 3): yalnızca `resolve` bu bayrağı true geçirir — exec'in
     *  çalıştırılabilmesi için kullanıcının onay ekranından geçmiş olması şart. */
    approved?: boolean;
    extraAllow?: Record<string, string[][]>;
    /** P0.2: canlı çıktı köprüsü (agent `tool_stream` olayı üretir). */
    onStream?: (stream: 'stdout' | 'stderr', data: string) => void;
    /** P0.2: ayarlardan gelen genel timeout üst sınırı. */
    maxTimeoutMs?: number;
    /** Görev listesi tohumu (compaction sonrası liste kaybolmasın). */
    todoSeed?: TodoState;
    /** Komut kademesi: `toolExec` uygulama kapısında yeniden denetlenir. */
    commandPolicy?: CommandPolicy;
    /** Faz 3: MCP havuzunda koşunun bağlamını seçen kök (varsayılan `root`). */
    mcpRoot?: string;
  },
): Promise<string> {
  if (
    call.name === 'read_file' ||
    call.name === 'read_files' ||
    call.name === 'list_dir' ||
    call.name === 'grep' ||
    call.name === 'glob'
  ) {
    return runFsTool(root, call);
  }
  if (
    call.name === 'lsp_diagnostics' ||
    call.name === 'lsp_definition' ||
    call.name === 'lsp_references' ||
    call.name === 'lsp_hover'
  ) {
    return runLspTool(root, call);
  }
  if (call.name === 'propose_patch') {
    return toolProposePatch(root, call);
  }
  if (call.name === 'edit_file') {
    return toolEditFile(root, call);
  }
  if (call.name === 'write_file') {
    return toolWriteFile(root, call);
  }
  if (call.name === 'create_snapshot') {
    return toolCreateSnapshot(root, call);
  }
  if (call.name === 'todo') {
    return applyTodoAction(deriveTodoState(history, opts?.todoSeed), call.args).output;
  }
  if (call.name === 'plan') {
    const steps = Array.isArray(call.args.steps)
      ? (call.args.steps as unknown[]).filter(
          (s): s is string => typeof s === 'string' && s.trim().length > 0,
        )
      : [];
    if (steps.length === 0) throw new Error(t('tool.planSteps'));
    // Faz 8 L2: adımlar görev id'leriyle eşleşir (todo ile işaretlenebilir).
    // ID'ler `call.id` tabanlıdır; sıra numarası yalnızca eski (id'siz)
    // kayıtlarda kullanılır ve o durumda geçmişteki adımlar sayılarak
    // başlangıç indeksi kaydırılır → ikinci `plan` çağrısı `plan-1`'i
    // yeniden üretip yanlış adımın tamamlanmasına yol açmaz.
    const ids = planStepIds(call, countPlanSteps(history));
    return `/// plan:\n${steps.map((s, i) => `${i + 1}. ${s.trim()}  [todo: ${ids[i]}]`).join('\n')}`;
  }
  if (typeof call.name === 'string' && call.name.startsWith('mcp:')) {
    // Faz 3: MCP havuzu kök başına anahtarlanır — yanlış kökün sunucu
    // bağlamına (cwd/env) düşmemek için çağrı kendi köküyle yapılır.
    return runMcpTool(call, opts?.mcpRoot ?? root);
  }
  if (call.name === 'exec' || call.name === 'exec_readonly') {
    return toolExec(root, call, mode, {
      approved: opts?.approved,
      extraAllow: opts?.extraAllow,
      onStream: opts?.onStream,
      maxTimeoutMs: opts?.maxTimeoutMs,
      readOnly: call.name === 'exec_readonly',
      commandPolicy: opts?.commandPolicy,
    });
  }
  throw new Error(`bilinmeyen araç: ${call.name}`);
}

/**
 * Faz 8 L1 — alt-agent aracı: salt-okunur keşif görevi.
 * Alt-agent kendi bütçesiyle çalışır, yazma araçları kapalıdır ve koordinatöre
 * tek bir metin döner. `disallowTools` sayesinde özyineleme yoktur.
 *
 * Faz F: geçmiş kırpma (`subagentContext`) ve sonuç sınırlama alt-agent
 * içinde yapılır; burada yalnızca kullanıcıya görünür bir not eklenir ki
 * "rapor kesildi" sessiz kalmasın.
 */
async function runSubagentTool(
  deps: AgentDeps,
  call: ToolCall,
  msgs: AgentHistoryItem[],
): Promise<string> {
  const task = strArg(call.args, 'task', '');
  if (!task.trim()) throw new Error(t('tool.subagentTask'));
  const res = await runSubagent(task, msgs, deps);
  const text = res.text.length > 0 ? res.text : t('tool.subagentEmpty');
  if (!res.truncated) return text;
  return `${text}\n${t('tool.subagentTruncated')}`;
}

/**
 * Faz 2 — diske/dosya alanına yazan araçlar.
 *
 * Aynı çalışma alanında paralel koşan ajanlar (koordinatör + worker'lar,
 * hatta farklı oturumlar) aynı anda yazmasın diye bu araçlar kök bazlı
 * çalışma alanı yazma kilidi altında tek sırada çalışır. Okumalar (`read_file`,
 * `grep`, …) ve yerel sunum araçları (`todo`, `plan`) kilit gerektirmez.
 */
export const WRITE_TOOL_NAMES: readonly string[] = [
  'write_file',
  'edit_file',
  'propose_patch',
  'create_snapshot',
  'exec',
];

/** Aracın dosya alanını değiştirip değiştirmediği (kilit kapısı). */
export function needsWriteLock(name: unknown): boolean {
  return typeof name === 'string' && WRITE_TOOL_NAMES.includes(name);
}

/**
 * Dosya bazlı kilit alan araçlar: yalnız hedef dosyanın kapsamı kilitlenir,
 * farklı dosyalara yazan ajanlar paralel yazabilir. Diğer değiştiren
 * araçlar (`exec`, `create_snapshot`) kök kapsamı alır — altındaki her
 * dosyayla çakışır.
 */
const FILE_SCOPED_WRITE_TOOLS: ReadonlySet<string> = new Set([
  'write_file',
  'edit_file',
  'propose_patch',
]);

/** Bir yazma aracı çağrısı için kilit kapsamı (saf; test edilebilir). */
export function writeScopeForTool(
  root: string | undefined,
  callName: unknown,
  args?: Record<string, unknown>,
): string {
  if (typeof callName === 'string' && FILE_SCOPED_WRITE_TOOLS.has(callName)) {
    return fileWriteScope(root, args?.path);
  }
  return writeLockScope(root);
}

/**
 * Değiştiren bir aracı çalışma alanı yazma kilidi altında koşar.
 *
 * `locked: true` çağrıldığında kilit daha önce alınmış sayılır (aramada
 * iç içe alma = kendi kendini kilitleme olmaması için).
 */
async function withWriteLock<T>(
  deps: AgentDeps,
  callName: unknown,
  fn: () => Promise<T>,
  opts?: { locked?: boolean; args?: Record<string, unknown> },
): Promise<T> {
  if (opts?.locked || !needsWriteLock(callName)) return fn();
  const scope = writeScopeForTool(deps.workspaceRoot, callName, opts?.args);
  let lease;
  try {
    lease = await acquireWriteLock(
      scope,
      {
        agentId: deps.agentId?.trim() || 'lead',
        ...(deps.agentName ? { agentName: deps.agentName } : {}),
        ...(deps.sessionId ? { sessionId: deps.sessionId } : {}),
      },
      { signal: deps.signal },
    );
  } catch (error) {
    // Kilit zaman aşımı/iptali modele anlaşılır bir sonuç olarak döner;
    // aksi halde çağrı sessizce "unknown tool error"a karışırdı.
    if (error instanceof Error && /^WriteLock/.test(error.name)) {
      throw new Error(`[write lock] ${error.message}`);
    }
    throw error;
  }
  try {
    return await fn();
  } finally {
    lease.release();
  }
}

/**
 * Yürürlükteki komut kademesini `deps` üzerinden oku (her kararda taze).
 *
 * `getCommandPolicy` verilmişse (uygulamada her zaman) canlı değer kazanır;
 * okuyucu hata verirse güvenli varsayılana (`ask`) düşülür — kademe asla
 * sessizce genişlemez.
 */
function resolveCommandPolicy(deps: AgentDeps): CommandPolicy {
  try {
    const live = deps.getCommandPolicy?.();
    if (live) return live;
  } catch {
    // Okuyucu bozuksa güvenli varsayılan.
  }
  return deps.commandPolicy ?? DEFAULT_COMMAND_POLICY;
}

/**
 * Bir tool çağrısını çalıştırır (alt-agent meta-aracı dahil).
 * `runToolImpl` (test enjeksiyonu) normal araçlar için kullanılır.
 */
async function executeTool(
  deps: AgentDeps,
  mode: ApprovalMode,
  call: ToolCall,
  msgs: AgentHistoryItem[],
  opts?: { locked?: boolean; leadState?: string },
): Promise<string> {
  if (call.name === 'delegate') {
    if (!deps.team) return 'delegate: no teammates are configured for this session';
    return executeDelegation(deps.team, call.args, msgs, deps.signal, {
      callId: call.id,
      ...(deps.sessionId ? { sessionId: deps.sessionId } : {}),
      ...(deps.runId ? { leadRunId: deps.runId } : {}),
      ...(opts?.leadState ? { leadState: opts.leadState } : {}),
    });
  }
  if (call.name === 'merge_worker') {
    if (!deps.team) return 'merge_worker: no teammates are configured for this session';
    // Merge ana kökü değiştirir: kök kapsamlı yazma kilidi altında koşar —
    // eşzamanlı başka yazımla yarışmaz. (`exec` adı kök kapsamını seçer.)
    return withWriteLock(
      deps,
      'exec',
      () => executeMergeWorker(deps.team!, call.args, deps.signal),
      {
        args: call.args,
      },
    );
  }
  if (call.name === 'team_task') {
    if (!deps.team || !deps.teamTasks) {
      return 'team_task: no team task board is available for this session';
    }
    return executeTeamTask(deps.teamTasks, call.args);
  }
  if (call.name === 'subagent') {
    return runSubagentTool(deps, call, msgs);
  }
  const run = () => {
    if (deps.runToolImpl) return deps.runToolImpl(call);
    return defaultRunTool(deps.workspaceRoot, mode, call, msgs, {
      extraAllow: deps.extraAllow,
      maxTimeoutMs: deps.execTimeoutMs,
      commandPolicy: resolveCommandPolicy(deps),
      mcpRoot: deps.mcpRoot ?? deps.workspaceRoot,
      ...(deps.todoSeed ? { todoSeed: deps.todoSeed } : {}),
      onStream: (stream, data) => deps.onEvent({ k: 'tool_stream', id: call.id, stream, data }),
    });
  };
  return withWriteLock(deps, call.name, run, { ...opts, args: call.args });
}

// ── Faz 1 G2: duraklatılabilir agent döngüsü (K2 reddet+devam) ─────────────

export type AgentStepResult =
  | { kind: 'done'; text: string; steps: number; usage?: UsageLike }
  | { kind: 'needs-approval'; pending: ToolCall[] };

export interface AgentRun {
  step(): Promise<AgentStepResult>;
  resolve(decisions: Array<{ id: string; approved: boolean }>): Promise<AgentStepResult>;
  serialize(): string;
  abort(): void;
}

interface PendingEntry {
  call: ToolCall;
  /** patch önizlemesi üretildiyse ilgili PendingPatch id'si (apply için). */
  patchId?: string;
  /** Doom-loop koruması: araç çalıştırılmaz, onay yalnızca devam içindir. */
  loopGuard?: boolean;
  /** D1 — kesilen `delegate`: restore sonrası onaysız sürdürülür. */
  autoResume?: boolean;
}

async function streamOneTurn(
  msgs: AgentHistoryItem[],
  deps: AgentDeps,
  state: { usage?: UsageLike; finalText: string },
  /** `tools: false` → adım bütçesi dolunca araçsız kapanış turu. */
  opts?: { tools?: boolean },
): Promise<{
  stepText: string;
  toolCalls: ToolCall[];
  thinking: Array<{ thinking: string; signature: string }>;
}> {
  let stepText = '';
  let toolCalls: ToolCall[] = [];
  let thinking: Array<{ thinking: string; signature: string }> = [];
  // Faz 7 A4: tur içi kümülatif (max) → tur sonunda toplama (sum) eklenir.
  let turnUsage: TokenUsage | undefined;
  // Kısmi çıktı üretildiyse retry aynı metni/araç çağrısını ikinci kez yazar.
  let moved = false;
  // Retry satırı, yeniden bağlanılan akıştan ilk veri gelince kaldırılır.
  let pendingRetry = false;
  const onChunk = (c: StreamChunk) => {
    if (pendingRetry) {
      pendingRetry = false;
      deps.onRetry?.(null);
    }
    if (c.usage) {
      turnUsage = mergeUsage(turnUsage, c.usage);
      // Akış sırasında gelen ara kullanım (ör. Anthropic `message_start` girdisi):
      // canlı sayaç hemen mutabakata geçsin; adım sonu muhasebe (`usage` olayı)
      // değişmez — turnUsage zaten birleştirilmiş hâli taşır.
      deps.onEvent({ k: 'usage_progress', usage: turnUsage });
    }
    if (c.text) {
      moved = true;
      stepText += c.text;
      state.finalText += c.text;
      deps.onEvent({ k: 'text', delta: c.text });
    }
    // Faz 4: reasoning dim blokta akar (kalıcı mesaja useAgent/useStream yazar).
    if (c.reasoning) {
      moved = true;
      deps.onEvent({ k: 'reasoning', delta: c.reasoning });
    }
    if (c.thinking && c.thinking.length > 0) {
      moved = true;
      thinking = [...thinking, ...c.thinking];
    }
    if (c.toolCalls && c.toolCalls.length > 0) {
      moved = true;
      toolCalls = [...toolCalls, ...c.toolCalls];
    }
  };
  // G6: 429/5xx + ağ hatalarında retry (400/401/abort retry etmez).
  let tools: ToolDefinition[] | undefined;
  if (opts?.tools !== false) {
    // Faz 1: takım tanımlıysa `delegate` aracı çekirdek sete eklenir. Worker
    // run'larında `deps.team` boştur → özyineleme ve gereksiz şema maliyeti yok.
    const rawTools = [
      ...CORE_TOOLS,
      ...(deps.team ? teamToolsFor(deps.team.isolation) : []),
      ...(deps.extraTools ?? []),
    ];
    tools = filterToolsForMode(rawTools, deps.toolsMode ?? deps.agentMode ?? 'build');
  }
  const runStream = async () => {
    // Faz 10: geçmişteki görsel referansları sağlayıcıya gönderirken data
    // URL'ye çözülür; run durumu (journal/serialize) referansları korur.
    let providerMessages: ChatItem[];
    try {
      providerMessages = await hydrateImageItems(toProviderMessages(msgs));
    } catch {
      providerMessages = toProviderMessages(msgs);
    }
    if (deps.streamImpl) {
      return deps.streamImpl({
        messages: providerMessages,
        tools: tools ?? [],
        onChunk,
        signal: deps.signal,
      });
    }
    const providerImpl = deps.streamProvider ?? getProvider(deps.provider);
    return providerImpl.stream({
      apiKey: deps.apiKey,
      model: deps.model,
      systemPrompt: deps.systemPrompt,
      messages: providerMessages,
      ...(deps.baseUrl ? { baseUrl: deps.baseUrl } : {}),
      ...(tools ? { tools } : {}),
      onChunk,
      signal: deps.signal,
      params: deps.params,
      ...(deps.thinkingLevel !== undefined ? { thinkingLevel: deps.thinkingLevel } : {}),
      ...(deps.thinkingBudgets !== undefined ? { thinkingBudgets: deps.thinkingBudgets } : {}),
      registry: deps.registry,
      // Faz 11: prompt cache.
      ...(deps.cachePrompts !== false
        ? { cachePrompts: true, promptCacheKey: deps.promptCacheKey }
        : {}),
    });
  };
  /**
   * Deneme bazlı anlık görüntü. Ağ hatası akışın ortasında geldiğinde kısmi
   * çıktıyı geri alıp turu yeniden deneriz; aksi halde metin/araç çağrıları
   * iki kez yazılırdı. UI tarafı `onAttemptStart`/`onAttemptRollback` ile
   * store'a yazılan deltaları aynı anda geri alır.
   */
  interface AttemptState {
    stepText: string;
    finalText: string;
    toolCalls: ToolCall[];
    thinking: Array<{ thinking: string; signature: string }>;
    turnUsage: TokenUsage | undefined;
    moved: boolean;
    ui: unknown;
  }
  const captureAttempt = (): AttemptState => ({
    stepText,
    finalText: state.finalText,
    toolCalls: [...toolCalls],
    thinking: [...thinking],
    turnUsage,
    moved,
    ui: deps.onAttemptStart?.(),
  });
  const restoreAttempt = (s: AttemptState) => {
    stepText = s.stepText;
    state.finalText = s.finalText;
    toolCalls = [...s.toolCalls];
    thinking = [...s.thinking];
    turnUsage = s.turnUsage;
    moved = s.moved;
    deps.onAttemptRollback?.(s.ui);
  };
  const runAttempt = async () => {
    const startedAt = Date.now();
    try {
      return await runStream();
    } catch (e) {
      if (isNetworkError(e)) {
        logWarn('agent.stream.network', {
          provider: deps.provider,
          model: deps.model,
          phase: e instanceof NetworkStreamError ? e.phase : 'before-response',
          hadContent: moved,
          // Teşhis: bağlantının ne kadar süre ayakta kaldığı (120 sn'lik
          // proxy timeout'u gibi uygulama kaynaklı kesmeleri ağdan ayırır).
          elapsedMs: Date.now() - startedAt,
          error: e instanceof Error ? e.message : String(e),
          ...(e instanceof NetworkStreamError && e.causeMessage ? { cause: e.causeMessage } : {}),
        });
      }
      throw e;
    }
  };
  // UI'nin "düşünüyor" durumuna geçebilmesi için model turu başlangıcı bildirilir.
  deps.onEvent({ k: 'turn_start' });
  let attempt = captureAttempt();
  await withRetry(
    (n) => {
      if (n > 0) attempt = captureAttempt();
      return runAttempt();
    },
    {
      retries: 2,
      onRetry: (info: RetryInfo) => {
        // Yeni deneme öncesi kısmi çıktıyı geri al (önce UI, sonra yerel birikim).
        restoreAttempt(attempt);
        pendingRetry = true;
        deps.onRetry?.(info);
      },
      // Ağ hatası çıktı aktıktan sonra da retry edilir (rollback sayesinde güvenli).
      // Diğer hatalarda (429/5xx) eski kural korunur: kısmi çıktı varsa karışmasın.
      shouldRetry: (e) => isNetworkError(e) || !moved,
    },
  );
  // Faz 7 A4: turun usage'ı toplama eklenir (her tur ayrı bir istektir).
  state.usage = sumUsage(state.usage, turnUsage);
  // P1: takım bütçesi lead + worker'lar arasında paylaşılan sayaçtan geçer.
  if (turnUsage && deps.budget) {
    deps.budget.add(usageTokens(turnUsage), costForTokens(turnUsage, deps.price));
  }
  // Bağlam göstergesi için **son adımın** kullanımı ayrıca bildirilir;
  // `done` olayı ise tur boyunca kümülatif toplamı taşır (maliyet).
  if (turnUsage) deps.onEvent({ k: 'usage', usage: turnUsage });
  return { stepText, toolCalls, thinking };
}

/**
 * Doom-loop koruması eşiği: aynı araç aynı girdilerle üst üste bu kadar kez
 * çağrılırsa döngü duraklatılır ve kullanıcı onayı istenir.
 */
export const LOOP_GUARD_THRESHOLD = 4;

/**
 * Araç imzası: ad + argümanlar. Anahtar sırası farkı aynı çağrı sayılır
 * (model JSON anahtarlarını her turda farklı sırayla üretebilir).
 */
function toolSignature(call: ToolCall): string {
  const args = (call.args ?? {}) as Record<string, unknown>;
  const stable = Object.keys(args)
    .sort()
    .map((k) => `${k}:${JSON.stringify(args[k])}`)
    .join(',');
  return `${call.name}(${stable})`;
}

/** Provider tarafından gelen dinamik alanları modele vermeden önce sınırlar. */
const MAX_TOOL_NAME_CHARS = 128;
const MAX_ERROR_DETAIL_CHARS = 1_000;

function boundedChars(value: string, max: number): string {
  if (max <= 0) return '';
  let count = 0;
  let total = 0;
  let out = '';
  for (const ch of value) {
    total++;
    if (count >= max) continue;
    out += ch;
    count++;
  }
  if (total <= count) return out;
  // Ellipsis de sınırın içinde kalsın: son Unicode scalar yerine geçer.
  return `${[...out].slice(0, -1).join('')}…`;
}

/** Tool adı provider protokolünde birebir korunur; metadata/loglarda sınırlanır. */
function boundedToolName(name: unknown): string {
  return boundedChars(String(name), MAX_TOOL_NAME_CHARS);
}

function boundedErrorDetail(value: unknown): string {
  return boundedChars(String(value), MAX_ERROR_DETAIL_CHARS).replace(/\s+/g, ' ').trim();
}

/**
 * Rust exec katmanı medium/hard çıktıyı önceden şekillendirebilir. Bu
 * payload TS katmanında küçük görünür; yine de artifact bilgisini fark edip
 * kullanıcıya doğru notice'i göstermeliyiz.
 */
function isPreShapedArtifact(raw: string): boolean {
  return /^\[tool output (?:truncated; middle omitted|redirected to file|omitted; artifact unavailable)/m.test(
    raw,
  );
}

function hasArtifactError(raw: string): boolean {
  return (
    raw.includes('artifact_error=') ||
    raw.includes('artifact unavailable') ||
    raw.includes('full-output file could not be stored') ||
    raw.includes('redirected to file could not be created')
  );
}

/**
 * Tüm tool sonuçları (başarılı, hata ve önizleme) aynı output politikasından
 * geçer. Modele giden metin İngilizce/yapılandırılmıştır; kullanıcıya gösterilen
 * notice ise i18n katmanından gelir.
 */
async function shapeToolOutput(deps: AgentDeps, raw: string): Promise<string> {
  const preShaped = isPreShapedArtifact(raw);
  const prepared = await prepareToolOutput(deps.workspaceRoot, raw, deps.outputStore);
  if (prepared.mode !== 'small' || preShaped) {
    const failed = !prepared.artifact && (prepared.mode !== 'small' || hasArtifactError(raw));
    deps.onEvent({
      k: 'notice',
      text: failed ? t('agent.outputArtifactFailed') : t('agent.outputClipped'),
    });
  }
  return prepared.text;
}

/**
 * İçe aktarılan/eski bir geçmişteki tool sonuçları da provider'a giderken
 * ortak output policy'den geçmelidir. Yeni sonuçlar `emitToolResult` ile
 * şekillendirilir; bu geçmiş normalizasyonu aynı kapıyı eski/ithal edilmiş
 * sonuçlara da uygular. Böylece restore veya import yolu raw bir tool
 * sonucunu policy dışına çıkaramaz.
 */
async function normalizeHistoricalToolResults(
  deps: AgentDeps,
  msgs: AgentHistoryItem[],
  count: number,
): Promise<void> {
  for (let index = 0; index < Math.min(count, msgs.length); index++) {
    const message = msgs[index];
    if (message.role !== 'tool' && !(message.role === 'system' && message.toolCallId)) {
      continue;
    }
    if (typeof message.content !== 'string') continue;
    // Rust tarafından önceden şekillendirilmiş sonuç tekrar artifact'a
    // yazılmamalı; aynı payload'ı olduğu gibi koruruz.
    if (isPreShapedArtifact(message.content)) continue;
    const shaped = await shapeToolOutput(deps, message.content);
    if (shaped !== message.content) {
      msgs[index] = { ...message, content: shaped };
    }
  }
}

type AuditDecision = 'allowed-auto' | 'allowed-approval' | 'denied' | 'approved' | 'rejected';

function audit(deps: AgentDeps, call: ToolCall, decision: AuditDecision, result: string): void {
  const sessionId = deps.auditSessionId;
  if (!sessionId && !deps.audit) return;
  const entry = {
    sessionId: sessionId ?? 'cli',
    tool: boundedToolName(call.name),
    // L6/L7: alan-adı redaksiyonu (apiKey/token/secret…) yapısal olarak
    // uygulanır; appendAudit ayrıca değer kalıplarını maskeler.
    argsPreview: JSON.stringify(redact(call.args ?? {})).slice(0, 200),
    decision,
    result: result.slice(0, 200),
  };
  if (deps.audit) {
    void Promise.resolve(deps.audit(entry)).catch(() => {});
    return;
  }
  void appendAudit(entry).catch(() => {});
}

/**
 * Faz 12 B.8 — kalıcı agent durumu.
 *
 * Uygulama yeniden başlatıldığında bekleyen onaylı iş kayboluyordu
 * ("yeniden başlatılamadı"). Durum JSON olarak `pending_approvals.run_state`
 * kolonuna yazılır ve boot'ta geri yüklenir → tur kaldığı yerden sürer.
 */
export interface AgentRunState {
  /** Konuşma geçmişi (mesajlar + araç sonuçları). */
  msgs: AgentHistoryItem[];
  /** Tamamlanmış tur sayısı (maxSteps sınırı korunur). */
  steps: number;
  /** O ana kadar üretilen metin. */
  finalText: string;
  /** Biriken kullanım (token). */
  usage: UsageLike | null;
  /**
   * Run'ın oluşturulduğu agent modu (`build` | `plan` | `ask`).
   *
   * Eskiden kaydedilmiyordu: yeniden başlatmada bekleyen onay **o anki**
   * oturum moduyla sürülüyordu → Build'te doğmuş bir `exec` onayı Plan
   * modunda çalışabiliyordu. Mod artık run state'inde taşınır ve
   * `resolve` aşamasında yeniden doğrulanır.
   */
  agentMode?: AgentMode;
  /** Onay bekleyen araç çağrıları. */
  pending: Array<{
    call: ToolCall;
    patchId?: string;
    loopGuard?: boolean;
    /** D1 — kesilen `delegate` çağrısı: kullanıcıya sorulmadan sürdürülür. */
    autoResume?: boolean;
  }>;
}

export function createAgentRun(
  history: AgentHistoryItem[],
  deps: AgentDeps,
  resume?: Partial<AgentRunState>,
): AgentRun {
  const mode: ApprovalMode = deps.approvalMode ?? 'manual';
  /**
   * Yürürlükteki agent modu. Restore edilmiş bir run kendi modunu taşır ve o
   * mod kazanır: böylece yeniden başlatmadan sonra kullanıcı başka bir moda
   * geçse bile run'ın araç seti/yasakları doğduğu moda göre belirlenir.
   */
  const runMode: AgentMode = resume?.agentMode ?? deps.agentMode ?? 'build';
  // `streamOneTurn` araç şemasını `toolsMode`/`agentMode`'a göre filtreler; etkin
  // modu deps'e yansıtarak model-öncesi filtre ile çalışma-anı yasağının
  // birbirinden ayrışmasını engelliyoruz. Alt-agent kendi modunu açıkça
  // belirtir (`toolsMode: 'plan'`) — koordinatörün run modu onu ezmemeli.
  const toolsMode: AgentMode = deps.toolsMode ?? runMode;
  const runDeps: AgentDeps =
    deps.agentMode === runMode && deps.toolsMode === toolsMode
      ? deps
      : { ...deps, agentMode: runMode, toolsMode };
  /**
   * Yürürlükteki yasak listesi: run'ın doğduğu mod **ve** o anki oturum modu.
   *
   * Mod kısıtlaması monotoniktir — kullanıcı daha kısıtlayıcı bir moda
   * geçtiğinde (build → plan/ask) bekleyen onaylar da engellenir. Tersi yönde
   * (plan → build) run'ın kendi modu geçerli kalır. Böylece "Plan modundayım,
   * salt-okunur" garantisi hiçbir sırayla kırılmaz.
   */
  const modeDisallow = (): string[] => {
    const liveMode = deps.agentMode ?? 'build';
    const list = [...(deps.disallowTools ?? []), ...getDisallowedToolsForMode(runMode)];
    if (liveMode !== runMode) {
      for (const name of getDisallowedToolsForMode(liveMode)) {
        if (!list.includes(name)) list.push(name);
      }
    }
    return list;
  };
  /**
   * Yürürlükteki komut kademesi — **her kararda** yeniden okunur.
   *
   * `getCommandPolicy` verilmişse (uygulamada her zaman) kullanıcı koşan tur
   * sırasında kademeyi daraltırsa bir sonraki araç çağrısı ve bekleyen onayın
   * çözümü anında engellenir; restart gerekmez. Verilmemişse sabit
   * `commandPolicy` (testler) ya da güvenli varsayılan `ask`.
   */
  const commandPolicyNow = (): CommandPolicy => resolveCommandPolicy(deps);
  // Varsayılan sınırsız: büyük dosyaları parça parça yazan ajan 8. adımda
  // kesilip yarım bırakmasın. Pozitif değer yalnızca isteğe bağlı güvenlik sönümü.
  const maxSteps = Math.max(0, deps.maxSteps ?? 0);
  // Resume: kayıtlı durum varsa geçmiş ondan gelir (yoksa verilen history).
  const msgs: AgentHistoryItem[] = resume?.msgs ? [...resume.msgs] : [...history];
  // Yalnızca run başlangıcındaki geçmiş normalize edilir. Bu turda üretilen
  // tool sonuçları zaten `emitToolResult` sınırından geçti.
  const initialMessageCount = msgs.length;
  let historicalResultsNormalized = false;
  /**
   * Provider'a giden tek tool-result sınırı. Buradan geçen sonuç hem UI'ye
   * gönderilir hem de konuşma geçmişine yazılır; böylece denied/loop-guard
   * gibi dallar policy dışında kalmaz.
   */
  const emitToolResult = async (
    call: ToolCall,
    ok: boolean,
    raw: string,
    persist = true,
  ): Promise<string> => {
    const output = await shapeToolOutput(deps, raw);
    deps.onEvent({ k: 'tool_result', id: call.id, ok, output });
    if (persist) {
      msgs.push({
        role: 'tool',
        toolCallId: call.id,
        toolName: boundedToolName(call.name),
        content: output,
        ...(ok ? {} : { isError: true }),
      });
    }
    return output;
  };
  let steps = resume?.steps ?? 0;
  let finalText = resume?.finalText ?? '';
  let usage: UsageLike | undefined = resume?.usage ?? undefined;
  let pending: PendingEntry[] = (resume?.pending ?? []).map((p) => ({
    call: p.call,
    ...(p.patchId ? { patchId: p.patchId } : {}),
    ...(p.loopGuard ? { loopGuard: true } : {}),
    ...(p.autoResume ? { autoResume: true } : {}),
  }));
  // Doom-loop sayacı: restore sonrası sıfırdan başlar (bekleyen guard onayı
  // zaten kayıtlıdır; onaylanırsa resolveInner sayacı sıfırlar).
  let lastToolSig = '';
  let repeatCount = 0;
  let aborted = false;
  const state = {
    get usage() {
      return usage;
    },
    set usage(u) {
      usage = u;
    },
    get finalText() {
      return finalText;
    },
    set finalText(t) {
      finalText = t;
    },
  };

  /**
   * D1 — `delegate` çağrısı başlarken lead run'ın anlık görüntüsü.
   * Pending'de yalnız bu çağrı `autoResume` ile durur: restart'ta kullanıcıya
   * yeniden onay sorulmadan delegate sürdürülür (çağrı zaten onaylanmıştı).
   */
  function leadSnapshotFor(call: ToolCall): string {
    const snapshot: AgentRunState = {
      msgs: [...msgs],
      steps,
      finalText,
      usage: usage ?? null,
      agentMode: runMode,
      pending: [{ call, autoResume: true }],
    };
    return JSON.stringify(snapshot);
  }

  async function runLoop(): Promise<AgentStepResult> {
    if (!historicalResultsNormalized) {
      await normalizeHistoricalToolResults(deps, msgs, initialMessageCount);
      historicalResultsNormalized = true;
    }
    let lastTurnHadTools = false;
    // `maxSteps === 0` sınırsız mod: model araçsız bir final cevap üretene
    // (veya kullanıcı iptal edene) kadar döner. Pozitif sınırda döngü burada
    // kırılır ve aşağıdaki kapanış turu devreye girer.
    let budgetBlocked = false;
    for (;;) {
      if (aborted || deps.signal?.aborted) break;
      if (deps.budget?.snapshot().exceeded) {
        budgetBlocked = true;
        break;
      }
      if (maxSteps > 0 && steps >= maxSteps) break;
      const turn = await streamOneTurn(msgs, runDeps, state);
      steps += 1;
      const budgetHit = deps.budget?.snapshot();
      if (budgetHit?.exceeded) {
        const limit =
          budgetHit.exceeded === 'tokens'
            ? `${budgetHit.tokens}/${budgetHit.maxTokens ?? '?'} tokens`
            : `$${budgetHit.costUsd.toFixed(4)}/$${(budgetHit.maxCostUsd ?? 0).toFixed(2)}`;
        deps.onEvent({ k: 'notice', text: t('agent.budgetLimitNotice', { limit }) });
        budgetBlocked = true;
        break;
      }
      const { stepText, toolCalls, thinking } = turn;
      lastTurnHadTools = toolCalls.length > 0;
      if (thinking.length > 0) {
        deps.onEvent({ k: 'thinking', blocks: thinking });
      }
      if (toolCalls.length === 0) break;
      msgs.push({
        role: 'assistant',
        content: stepText,
        toolCalls: [...toolCalls],
        ...(thinking.length > 0 ? { thinking: [...thinking] } : {}),
      });
      const nextPending: PendingEntry[] = [];
      const effectiveDisallow = modeDisallow();
      /**
       * Bu turda paralelleştirilebilir okumalar. Sonuçlar daha sonra **çağrı
       * sırasıyla** yazılır; UI aynı turda gelen 5 okumayı tek tek beklemez.
       */
      const deferredReads: ToolCall[] = [];
      const flushDeferredReads = async (): Promise<void> => {
        if (deferredReads.length === 0) return;
        const calls = deferredReads.splice(0, deferredReads.length);
        if (aborted || deps.signal?.aborted) return;
        const results = await Promise.all(
          calls.map(async (call) => {
            try {
              return { call, out: await executeTool(deps, mode, call, msgs) };
            } catch (e) {
              return { call, error: e instanceof Error ? e : new Error(String(e)) };
            }
          }),
        );
        for (const r of results) {
          if (aborted || deps.signal?.aborted) break;
          if (r.error) {
            const out = await emitToolResult(r.call, false, r.error.message);
            audit(deps, r.call, 'allowed-auto', out);
          } else {
            const out = await emitToolResult(r.call, true, r.out);
            audit(deps, r.call, 'allowed-auto', out);
          }
        }
      };
      for (let i = 0; i < toolCalls.length; i++) {
        const call = toolCalls[i];
        if (aborted || deps.signal?.aborted) break;
        deps.onEvent({ k: 'tool_call', call });

        // Doom-loop koruması: aynı araç aynı girdilerle üst üste N kez
        // gelirse çalıştırmadan duraklat, kullanıcı onayını iste.
        const sig = toolSignature(call);
        if (sig === lastToolSig) repeatCount += 1;
        else {
          lastToolSig = sig;
          repeatCount = 1;
        }
        if (repeatCount >= LOOP_GUARD_THRESHOLD) {
          // Önce bu turda biriken okumaları yaz, sonra kalan çağrıları atla.
          await flushDeferredReads();
          deps.onEvent({
            k: 'notice',
            text: t('agent.loopGuardNotice', { count: LOOP_GUARD_THRESHOLD }),
          });
          nextPending.push({ call, loopGuard: true });
          // Aynı turdaki kalan çağrılar çalıştırılmaz; yine de her tool_use
          // için bir tool_result yazılır (provider protokolü bozulmasın).
          for (const skipped of toolCalls.slice(i + 1)) {
            await emitToolResult(skipped, false, t('agent.loopGuardSkipped'));
          }
          break;
        }

        const decision = decideTool(
          call.name,
          call.args,
          mode,
          deps.extraAllow ?? {},
          commandPolicyNow(),
        );
        // M2: `mcp:*` gibi önek desenleri `includes` ile eşleşmez — helper
        // joker desteğiyle kontrol eder (plan/ask'ta MCP çağrısı çalışamaz).
        if (isToolDisallowed(String(call.name), effectiveDisallow)) {
          const out = `[tool error]\ncode=tool_disallowed\nmode=${boundedErrorDetail(runMode)}\nmessage=hata: ${boundedErrorDetail(runMode)} mod bu aracı kullanamaz: ${boundedToolName(call.name)}`;
          await emitToolResult(call, false, out);
          // L5: mod/alt-agent yasağı da denetim kaydına düşer — `decideTool`
          // reddiyle simetrik (eskiden yalnız tool_result üretiliyordu).
          audit(deps, call, 'denied', out);
          continue;
        }
        if (!decision.allowed) {
          // Kademe reddi ayrı kodla raporlanır (`command_policy_off|readonly`):
          // model bunu "komutlar kapalı" olarak görür ve ısrar etmeyi bırakır.
          const code = decision.code ?? 'policy_denied';
          const out = `[tool error]\ncode=${code}\nreason=hata: ${boundedErrorDetail(decision.reason ?? 'yasaklı')}`;
          await emitToolResult(call, false, out);
          audit(deps, call, 'denied', out);
          continue;
        }
        // A2: worker yazma kapsamı — politikadan sonra, onaydan ÖNCE.
        // Kapsam dışı çağrı onay kartına bile düşmez (worker onay isteyemez;
        // koordinatörün kapsam kararı kullanıcıya sorulmaz).
        const scopeDenied = writeScopeViolation(
          deps.writePaths,
          call.name,
          call.args as Record<string, unknown>,
        );
        if (scopeDenied) {
          const out = `[tool error]\ncode=${WRITE_SCOPE_ERROR_CODE}\nreason=${boundedErrorDetail(scopeDenied)}`;
          await emitToolResult(call, false, out);
          audit(deps, call, 'denied', out);
          continue;
        }
        const needsApproval = decision.allowed && !decision.autoApproved;
        if (needsApproval) {
          // Patch ise önizleme üret (salt-okuma) ama msgs'e yazma — UI extras'ta gösterilir.
          if (call.name === 'propose_patch' || call.name === 'edit_file') {
            try {
              // Gerçek akışta preview PendingPatch oluşturur; mock'ta string döner.
              const before = new Set(listPending().map((p) => p.id));
              const preview = await (deps.runToolImpl
                ? deps.runToolImpl(call)
                : defaultRunTool(deps.workspaceRoot, mode, call, msgs, {
                    extraAllow: deps.extraAllow,
                    mcpRoot: deps.mcpRoot ?? deps.workspaceRoot,
                    ...(deps.todoSeed ? { todoSeed: deps.todoSeed } : {}),
                  }));
              const after = listPending();
              const created = after.find((p) => !before.has(p.id));
              const shapedPreview = await shapeToolOutput(deps, preview);
              deps.onEvent({
                k: 'tool_preview',
                id: call.id,
                output: shapedPreview,
              });
              nextPending.push({ call, patchId: created?.id });
              audit(deps, call, 'allowed-approval', shapedPreview);
            } catch (e) {
              const out = await emitToolResult(
                call,
                false,
                e instanceof Error ? e.message : String(e),
                false,
              );
              nextPending.push({ call });
              audit(deps, call, 'allowed-approval', out);
            }
          } else {
            nextPending.push({ call });
            audit(deps, call, 'allowed-approval', JSON.stringify(call.args ?? {}));
          }
          continue;
        }
        // Salt-okunur okumaları aynı turda paralel koş; sonuçlar döngü sonunda
        // çağrı sırasıyla yazılır. Test enjeksiyonu (`runToolImpl`) sıralı kalır.
        if (!deps.runToolImpl && PARALLEL_READ_TOOLS.has(call.name)) {
          deferredReads.push(call);
          continue;
        }
        try {
          // Faz 9 P9.0 (B2): onaysız yazma yolunda (`auto-edit`) `propose_patch` /
          // `edit_file` yalnızca *pending patch* üretir; asıl yazma `applyPendingPatch`
          // ile olur ve o yol **sadece onay akışında** çalışırdı → dosya hiç
          // değişmiyordu, agent "yazdım" diyordu. Üretilen patch burada uygulanır.
          const toolOpts: { locked?: boolean; leadState?: string } = { locked: true };
          if (
            call.name === 'delegate' &&
            i === toolCalls.length - 1 &&
            deferredReads.length === 0
          ) {
            toolOpts.leadState = leadSnapshotFor(call);
          }
          const out = await withWriteLock(
            deps,
            call.name,
            async () => {
              const beforePatches = new Set(listPending().map((p) => p.id));
              const toolOut = await executeTool(deps, mode, call, msgs, toolOpts);
              let result = toolOut;
              if (call.name === 'propose_patch' || call.name === 'edit_file') {
                const created = listPending().find((p) => !beforePatches.has(p.id));
                if (created) {
                  const applied = await applyPendingPatch(deps.workspaceRoot, created.id);
                  result = `${toolOut}\n${applied}`;
                }
              }
              return result;
            },
            { args: call.args },
          );
          const clipped = await emitToolResult(call, true, out);
          audit(deps, call, 'allowed-auto', clipped);
        } catch (e) {
          const out = await emitToolResult(call, false, e instanceof Error ? e.message : String(e));
          audit(deps, call, 'allowed-auto', out);
        }
      }
      await flushDeferredReads();
      if (nextPending.length > 0) {
        pending = nextPending;
        return { kind: 'needs-approval', pending: pending.map((p) => p.call) };
      }
    }
    /**
     * Yalnızca sınırlı modda (`maxSteps > 0`): adım bütçesi bir araç turuyla
     * tükendiğinde döngüden çıkılır, transkriptin sonu araç çıktısı kalır ve
     * kullanıcı "cevap gelmedi" sanır. Modele araçsız bir kapanış turu verip
     * topladığı bulgularla cevabı yazmasını iste.
     * (İptal edilen run'larda ek istek atılmaz.)
     */
    if (
      maxSteps > 0 &&
      lastTurnHadTools &&
      steps >= maxSteps &&
      !budgetBlocked &&
      !aborted &&
      !deps.signal?.aborted
    ) {
      deps.onEvent({ k: 'notice', text: t('agent.stepLimitNotice', { count: maxSteps }) });
      const closing = await streamOneTurn(
        [...msgs, { role: 'user', content: FINAL_ANSWER_PROMPT }],
        runDeps,
        state,
        { tools: false },
      );
      if (closing.stepText.trim().length === 0) {
        deps.onEvent({ k: 'notice', text: t('agent.stepLimitNoAnswer') });
      }
    }
    deps.onEvent({ k: 'done', usage });
    return { kind: 'done', text: finalText, steps, usage };
  }

  // M1 — per-kart onay: iki kart hızlı tıklanırsa `resolve` çağrıları
  // çakışabilir (ikisi de aynı `pending` dizisini görüp aynı çağrıyı iki kez
  // çalıştırabilir). Çağrılar sıraya alınır; ikinci karar birincisi
  // bitmeden işlenmez. Kuyruk hata durumunda da canlı kalır.
  let resolveQueue: Promise<unknown> = Promise.resolve();

  async function resolveInner(
    decisions: Array<{ id: string; approved: boolean }>,
  ): Promise<AgentStepResult> {
    const byId = new Map(decisions.map((d) => [d.id, d.approved]));
    // M1 (per-kart onay): karar VERİLMEYEN bekleyenler düşürülmez, kuyrukta
    // kalır. Eski davranış her çağrıya karar gelmiş gibi varsayıldığı için
    // tek kartın "Onayla" düğmesi (App tümünü gönderiyordu) tümünü
    // çalıştırıyordu. Protokol bozulmaz: `runLoop` yalnız TÜM bekleyenler
    // cevaplandıktan sonra çağrılır → tool_use/tool_result eşleşmesi tam.
    const stillPending: PendingEntry[] = [];
    let matched = 0;
    let loopGuardStopped = false;
    for (const entry of pending) {
      const approved = byId.get(entry.call.id);
      if (approved === undefined) {
        stillPending.push(entry);
        continue;
      }
      matched += 1;
      if (approved) {
        // Mod yasağı onay anında YENİDEN doğrulanır. `loopGuard` onayı aracı
        // hiç çalıştırmadığı (yalnızca sayacı sıfırladığı) için hariç tutulur.
        // Senaryo: Build modunda doğmuş bir `exec` onayı yeniden başlatmadan
        // sonra Plan/Ask modunda onaylanırsa çalışmamalıdır.
        const approveDisallow = modeDisallow();
        if (!entry.loopGuard && isToolDisallowed(String(entry.call.name), approveDisallow)) {
          const out = `[tool error]\ncode=tool_disallowed\nmode=${boundedErrorDetail(runMode)}\nmessage=hata: ${boundedErrorDetail(runMode)} mod bu aracı kullanamaz: ${boundedToolName(entry.call.name)}`;
          await emitToolResult(entry.call, false, out);
          audit(deps, entry.call, 'denied', out);
          continue;
        }
        // A2: onay anında yazma kapsamı yeniden doğrulanır. Onay kartı eski
        // bir kapsamla (ya da restart öncesi) doğmuş olabilir; kullanıcı
        // onaylasa bile kapsam dışı çağrı çalışmaz.
        if (!entry.loopGuard) {
          const scopeDenied = writeScopeViolation(
            deps.writePaths,
            entry.call.name,
            entry.call.args as Record<string, unknown>,
          );
          if (scopeDenied) {
            const out = `[tool error]\ncode=${WRITE_SCOPE_ERROR_CODE}\nreason=${boundedErrorDetail(scopeDenied)}`;
            await emitToolResult(entry.call, false, out);
            audit(deps, entry.call, 'denied', out);
            continue;
          }
          // Komut kademesi onay anında YENİDEN doğrulanır: kart doğduktan
          // sonra kullanıcı kademeyi daraltmış olabilir (`off`/`readonly`).
          // Onay kuyrukta kalmış eski bir `exec`i çalıştırmamalı.
          if (isCommandTool(entry.call.name)) {
            const recheck = decideTool(
              entry.call.name,
              entry.call.args as Record<string, unknown>,
              mode,
              deps.extraAllow ?? {},
              commandPolicyNow(),
            );
            if (!recheck.allowed) {
              const out = `[tool error]\ncode=${recheck.code ?? 'policy_denied'}\nreason=hata: ${boundedErrorDetail(recheck.reason ?? 'yasaklı')}`;
              await emitToolResult(entry.call, false, out);
              audit(deps, entry.call, 'denied', out);
              continue;
            }
          }
        }
        try {
          if (entry.loopGuard) {
            // Kullanıcı tekrar eden döngüye devam demiş: aracı ÇALIŞTIRMA.
            // Sadece sayacı sıfırla ve modele farklı bir yol izlemesini söyle.
            repeatCount = 0;
            lastToolSig = '';
            const msg = t('agent.loopGuardApproved');
            await emitToolResult(entry.call, true, msg);
            audit(deps, entry.call, 'approved', msg);
            continue;
          }
          // Patch + preview varsa apply et, yoksa (mock/exec) tool'u çalıştır.
          if (
            (entry.call.name === 'propose_patch' || entry.call.name === 'edit_file') &&
            entry.patchId
          ) {
            // Apply da kilit altında: önizleme sonrası başka agent dosyayı
            // değiştirmişse kilit + tazelik kontrolü (applyPendingPatch) korur.
            const msg = await withWriteLock(
              deps,
              entry.call.name,
              () => applyPendingPatch(deps.workspaceRoot, entry.patchId as string),
              { args: entry.call.args as Record<string, unknown> },
            );
            await emitToolResult(entry.call, true, msg);
            audit(deps, entry.call, 'approved', msg);
          } else if (entry.call.name === 'propose_patch' || entry.call.name === 'edit_file') {
            // O7: patchId YOK — preview üretilememişti (catch) ya da restart
            // sonrası patch belleği boştu. Tool'u sessizce yeniden koşturup
            // "pre-view + /apply" önizleme metnini başarı gibi vermek
            // YALANCI başarıydı (dosya yazılmamıştı). Bu turda üretilen yeni
            // bekleyen yama hemen uygulanır (onay zaten alındı).
            const result = await withWriteLock(
              deps,
              entry.call.name,
              async () => {
                const before = new Set(listPending().map((p) => p.id));
                const out0 = await (deps.runToolImpl
                  ? deps.runToolImpl(entry.call)
                  : defaultRunTool(deps.workspaceRoot, mode, entry.call, msgs, {
                      approved: true,
                      extraAllow: deps.extraAllow,
                      mcpRoot: deps.mcpRoot ?? deps.workspaceRoot,
                      ...(deps.todoSeed ? { todoSeed: deps.todoSeed } : {}),
                    }));
                const created = listPending().find((p) => !before.has(p.id));
                if (!created) return out0;
                return `${out0}\n${await applyPendingPatch(deps.workspaceRoot, created.id)}`;
              },
              { args: entry.call.args as Record<string, unknown> },
            );
            const clipped0 = await emitToolResult(entry.call, true, result);
            audit(deps, entry.call, 'approved', clipped0);
          } else {
            // Y2 (Faz 3): exec yalnızca buradan (resolve) çalışır — `approved: true`
            // başka hiçbir çağrı noktasına geçmez.
            const delegateOpts =
              entry.call.name === 'delegate' && pending.length === 1
                ? { leadState: leadSnapshotFor(entry.call) }
                : undefined;
            const out = await withWriteLock(
              deps,
              entry.call.name,
              async () =>
                // Meta-araçlar (delegate/subagent/merge_worker) yalnız executeTool'da
                // çözülür; defaultRunTool'a doğrudan gitmek onları "bilinmeyen araç"
                // yapardı. `merge_worker` her modda onaya düştüğü için bu yol
                // zorunludur (onay sonrası kök yazma kilidi executeTool'da alınır).
                entry.call.name === 'delegate' ||
                entry.call.name === 'subagent' ||
                entry.call.name === 'merge_worker'
                  ? executeTool(deps, mode, entry.call, msgs, delegateOpts)
                  : deps.runToolImpl
                    ? deps.runToolImpl(entry.call)
                    : defaultRunTool(deps.workspaceRoot, mode, entry.call, msgs, {
                        approved: true,
                        extraAllow: deps.extraAllow,
                        maxTimeoutMs: deps.execTimeoutMs,
                        commandPolicy: resolveCommandPolicy(deps),
                        mcpRoot: deps.mcpRoot ?? deps.workspaceRoot,
                        ...(deps.todoSeed ? { todoSeed: deps.todoSeed } : {}),
                        onStream: (stream, data) =>
                          deps.onEvent({ k: 'tool_stream', id: entry.call.id, stream, data }),
                      }),
              { args: entry.call.args as Record<string, unknown> },
            );
            const clipped = await emitToolResult(entry.call, true, out);
            audit(deps, entry.call, 'approved', clipped);
          }
        } catch (e) {
          const out = await emitToolResult(
            entry.call,
            false,
            e instanceof Error ? e.message : String(e),
          );
          audit(deps, entry.call, 'approved', out);
        }
      } else if (entry.loopGuard) {
        // Döngü koruması reddedildi: işlemleri TAMAMEN durdur, model yeni
        // bir tur daha atmaz (K2'nin aksine burada zincir kırılır).
        const out = t('agent.loopGuardRejected');
        await emitToolResult(entry.call, false, out);
        audit(deps, entry.call, 'rejected', out);
        loopGuardStopped = true;
      } else {
        // K2: reddet + devam et — döngü kırılmaz.
        const out = 'kullanıcı reddetti — alternatif bir yol öner';
        await emitToolResult(entry.call, false, out);
        audit(deps, entry.call, 'rejected', out);
      }
    }
    // Döngü koruması reddedildiyse bekleyenlerin geri kalanı da iptal edilir.
    const remaining = loopGuardStopped ? [] : stillPending;
    // M1: kararı gelmeyen bekleyenler kuyrukta kaldı → tur runLoop'e
    // gitmez (protokol/tool_result eşleşmesi tam kalır). Tüm bekleyenler
    // cevaplandığında aşağıda normal akışla döngü devam eder.
    pending = remaining;
    if (loopGuardStopped) {
      deps.onEvent({ k: 'done', usage });
      return { kind: 'done', text: finalText, steps, usage };
    }
    if (pending.length > 0) {
      return { kind: 'needs-approval', pending: pending.map((p) => p.call) };
    }
    // Gecikmiş/tekrarlanmış karar (hiçbir bekleyene denk gelmedi): döngüyü
    // yeniden başlatma — aksi halde fazladan bir model turu atılırdı.
    if (matched === 0) {
      return { kind: 'done', text: finalText, steps, usage };
    }
    return runLoop();
  }

  return {
    async step(): Promise<AgentStepResult> {
      if (pending.length > 0) {
        // D1: yarıda kalan `delegate` (autoResume) onay beklemez — kaldığı
        // yerden sürülür; diğer bekleyenler yine kullanıcı kararına kalır.
        const auto = pending.filter((p) => p.autoResume);
        if (auto.length > 0) {
          const next = resolveQueue.then(() =>
            resolveInner(auto.map((p) => ({ id: p.call.id, approved: true }))),
          );
          resolveQueue = next.catch(() => undefined);
          return next;
        }
        return { kind: 'needs-approval', pending: pending.map((p) => p.call) };
      }
      return runLoop();
    },
    resolve(decisions: Array<{ id: string; approved: boolean }>): Promise<AgentStepResult> {
      const next = resolveQueue.then(() => resolveInner(decisions));
      // Kuyruk hata yüzünden kilitlenmesin (hata çağırana iletilir).
      resolveQueue = next.catch(() => undefined);
      return next;
    },
    serialize(): string {
      const state: AgentRunState = {
        msgs,
        steps,
        finalText,
        usage: usage ?? null,
        agentMode: runMode,
        pending: pending.map((p) => ({
          call: p.call,
          ...(p.patchId ? { patchId: p.patchId } : {}),
          ...(p.loopGuard ? { loopGuard: true } : {}),
          ...(p.autoResume ? { autoResume: true } : {}),
        })),
      };
      return JSON.stringify(state);
    },
    abort(): void {
      aborted = true;
    },
  };
}

export { applyPendingPatch, undoLastPatch };
export { createSnapshot, listSnapshots, restoreSnapshot, deleteSnapshot } from './tools/snapshot';
