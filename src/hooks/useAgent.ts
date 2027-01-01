import { useCallback, useRef } from 'react';
import {
  buildAgentHistory,
  createAgentRun,
  type AgentRun,
  type AgentHistoryItem,
  type AgentRunState,
} from '../lib/engine/agent';
import { listApprovals, queueApproval, takeApproval } from '../lib/engine/approvals';
import { captureApprovalBases } from '../lib/engine/approvalBase';
import { appendAudit, appendUsageEvent } from '../lib/db';
import { costForTokens } from '../lib/pricing';
import { decideTool, parseCustomAllowList } from '../lib/engine/policy';
import {
  commandPolicyBlocksTool,
  isCommandTool,
  normalizeCommandPolicy,
} from '../lib/engine/commandPolicy';
import type { CommandPolicy } from '../lib/engine/types';
import { supportsTools } from '../lib/engine/providers';
import { createId, useSessionStore } from '../store/session';
import { useAgentActivityStore, type AgentActivityPatch } from '../store/agentActivity';
import { useTeamActivityStore } from '../store/teamActivity';
import { useSettingsStore } from '../store/settings';
import { deriveApprovalMode, useWorkspaceStore } from '../store/workspace';
import { labelOfRoot } from '../lib/workspace';
import { runRootForSession } from '../lib/workspaceScope';
import { normalizeTeamSpec, teamRosterPrompt } from '../lib/engine/team';
import { normalizeTeamTasks, teamTasksPrompt, type TeamTaskContext } from '../lib/engine/teamTasks';
import { createTeamBudgetTracker, normalizeTeamBudgetLimits } from '../lib/engine/teamBudget';
import { apiKeyFor, providerDisabledMessage, providerNeedsKey } from './useStream';
import { formatProviderError, NetworkStreamError, type RetryInfo } from '../lib/providers/common';
import { buildCustomProvider } from '../lib/providers/custom';
import { PROVIDER_IDS, getModel, resolveModels } from '../lib/providers';
import { resolveThinkingLevel } from '../lib/providers/thinking';
import { compactionLimitFor, windowFor } from '../lib/engine/tokens';
import { compactHistory, shouldCompact } from '../lib/engine/compact';
import { lastRequestTokens } from '../lib/engine/contextUsage';
import { applyMemo, memoToPersisted, resolveMemo, setMemo } from '../lib/engine/compactionMemo';
import { buildRepoContext } from '../lib/engine/repoContext';
import { logError, logInfo, redact } from '../lib/logger';
import { promptCacheKey } from '../lib/providers/promptCache';
import { deriveTodoState } from '../lib/engine/tools/todo';
import { skillTokens, skillsPrompt } from '../lib/engine/skills';
import { configureMcp, mcpBudgetSnapshot, mcpToolsForAgent } from '../lib/engine/mcp/pool';
import { mcpBudgetNotice } from '../lib/mcpToolNotice';
import { makeSummarizeFn, summarizerConfig } from '../lib/summarize';
import { useT } from '../lib/i18n';
import { t } from '../lib/i18n/core';
import type { AgentMode, Provider, ToolEvent } from '../types';
import { isBlankAssistantMessage } from '../lib/message';
import { getModePrompt, normalizeAgentMode, resolveRestoreMode } from '../lib/engine/agentModes';
import { cancelWriteLocksForSession, resetWriteLocks } from '../lib/engine/writeLock';
import {
  createWorkerApprovalGate,
  isWorkerRunApproval,
  splitWorkerDecisions,
} from '../lib/engine/workerApprovals';
import { delegationJournalStore } from '../lib/engine/delegationJournal';
import { makeTeamRunner } from './teamWorkerRunner';
import { previewArgs, toolTarget } from '../lib/engine/toolPreview';
import { normalizeOutput, stripAnsi } from '../lib/toolOutputDisplay';
import type { AgentEvent, ToolCall, ToolDefinition } from '../lib/engine/types';
import { createDeltaBatcher } from '../lib/deltaBatch';
import { inputSeedOf } from '../lib/liveUsage';
import {
  beginLiveUsage,
  endLiveUsage,
  pushLiveReasoning,
  pushLiveText,
  reconcileLiveUsage,
} from '../store/liveUsage';
import { refImagesAsync } from '../lib/imageDepot';

/**
 * Arka plan compaction: tur bittikten sonra geçmiş bir sonraki turda
 * sıkıştırma eşiğini aşıyorsa özetlemeyi kullanıcı beklemeden (sonraki mesajı
 * yazarken) yapıp hafızaya yazar. Sonraki gönderim hazır özeti bulur ve
 * senkron özetleme beklemesi ortadan kalkar. Aynı oturum için eşzamanlı ikinci
 * arka plan işi başlatılmaz; hata sessizce yutulur (senkron yol yine çalışır).
 */
const bgCompactions = new Set<string>();

function scheduleBackgroundCompaction(sessionId: string): void {
  if (bgCompactions.has(sessionId)) return;
  bgCompactions.add(sessionId);
  void (async () => {
    try {
      const settings = useSettingsStore.getState();
      const session = useSessionStore.getState().sessions.find((s) => s.id === sessionId);
      if (!session || session.bodyUnloaded) return;
      const msgs = session.messages;
      const raw = buildAgentHistory(msgs, '');
      const memo = resolveMemo<AgentHistoryItem>(sessionId, session.compaction);
      const hist = applyMemo(memo, raw);
      const model = session.model || settings.currentModel;
      const providerName = session.provider || settings.currentProvider;
      const limit = compactionLimitFor(model, settings.customModels);
      const actual = lastRequestTokens(msgs);
      if (!shouldCompact(hist, limit, actual)) return;
      const cfg = summarizerConfig({
        currentProvider: providerName,
        currentModel: model,
        summarizerProvider: settings.summarizerProvider,
        summarizerModel: settings.summarizerModel,
        apiKeys: settings.apiKeys,
        customModels: settings.customModels,
        baseUrlOverride: settings.baseUrlOverride,
      });
      if (!cfg) return;
      const compacted = await compactHistory({
        history: hist,
        budget: limit,
        actualTokens: actual,
        summarize: makeSummarizeFn(cfg),
      });
      if (compacted === hist) return;
      const at = Date.now();
      const coveredIds = hist.map((h) => h.id).filter((x): x is string => typeof x === 'string');
      setMemo(sessionId, at, compacted, { coveredIds });
      const memoForm = { at, items: compacted, coveredIds };
      useSessionStore.getState().setCompaction(sessionId, memoToPersisted(memoForm));
      logInfo('agent.compact.background', {
        sessionId,
        before: hist.length,
        after: compacted.length,
      });
    } catch {
      // Arka plan işi: başarısızlık sonraki turdaki senkron yola düşer.
    } finally {
      bgCompactions.delete(sessionId);
    }
  })();
}

export interface AgentToolLine {
  type: 'sys' | 'err' | 'warn';
  content: string;
  /** Varsa satır yapılandırılmış bir araç çağrısıdır (kart render edilir). */
  tool?: ToolEvent;
}

/**
 * Faz 3: canlı araç çıktısı (`tool_stream`) için birleştirme penceresi.
 * Her stdout parçası App'te ayrı bir extras güncellemesi + timeline hesabı
 * tetikliyordu; 100 ms'lik pencere bunu saniyede ~10 yazmaya indirir.
 */
export const TOOL_LINE_FLUSH_MS = 100;

/** Faz 1 G2/G5: oturum başına aktif run (onayda durur, resolve ile devam eder). */
interface ActiveAgentRun {
  run: AgentRun;
  /** Aktivite olaylarının bu run'a bağlı kaldığı sabit kimlik. */
  activityRunId: string;
}

const activeRuns = new Map<string, ActiveAgentRun>();

/**
 * D1 — açılışta delegasyon günlüğünden sürülen oturumlar. Boot'taki dürüst
 * "yarım kalan delegasyon" uyarısı bu oturumlar için gösterilmez; günlük
 * otomatik sürer ve çağrı tamamlanınca tool-result eklenir.
 */
const delegationResumeSessions = new Set<string>();

export function isDelegationRecoveryActive(sessionId: string): boolean {
  return delegationResumeSessions.has(sessionId);
}

/**
 * Faz 1 — takım worker'larının iptal denetleyicileri (runId → controller).
 *
 * Worker'lar üst run'ın içinde ama kendi `assistantId`/`runId`'leriyle yaşar;
 * kullanıcı tek bir worker'ı Takım pane'inden durdurabilsin diye ayrı tutulur.
 */
const teamAbortControllers = new Map<string, AbortController>();

/**
 * B1 — run-scoped worker onay kapısı. Worker'ın onay bekleyen çağrıları burada
 * kayıtlıdır; kullanıcı kararı `resolvePending` içinde önce buraya yönlendirilir
 * (lead run'ına değil). Oturumdan bağımsız modül ömrü vardır; geçmiş id'ler
 * stale kart tıklamasında lead'e sızmayı engeller.
 */
const workerApprovalGate = createWorkerApprovalGate();

/** Tek bir worker'ı iptal eder (Takım pane'i). */
export function abortTeamRun(runId: string): void {
  teamAbortControllers.get(runId)?.abort();
}

/** Bir oturumun çalışan tüm worker'larını iptal eder. */
export function abortTeamRunsForSession(sessionId: string): void {
  const runs = useTeamActivityStore.getState().runs;
  for (const [runId, ctrl] of teamAbortControllers) {
    if (runs[runId]?.sessionId === sessionId) ctrl.abort();
  }
  useTeamActivityStore.getState().endForSession(sessionId, 'aborted');
}

/** Tüm worker'ları iptal eder (toplu durdurma). */
export function abortAllTeamRuns(): void {
  for (const ctrl of teamAbortControllers.values()) ctrl.abort();
  useTeamActivityStore.getState().endAll();
}

/**
 * Faz 1: oturum başına aktif delta tamponunun flush kancası. `resolvePending`
 * gibi handler referansına sahip olmayan yollar, tur sonu temizliğinden önce
 * bekleyen metni yazabilsin diye tutulur.
 */
const runHandlerFlush = new Map<string, { handler: RunEventHandler; flush: () => void }>();

function registerRunHandler(sessionId: string, handler: RunEventHandler): void {
  runHandlerFlush.set(sessionId, { handler, flush: handler.flush });
}

function flushRunDeltas(sessionId: string): void {
  runHandlerFlush.get(sessionId)?.flush();
}

function releaseRunHandler(sessionId: string, handler: RunEventHandler): void {
  if (runHandlerFlush.get(sessionId)?.handler === handler) runHandlerFlush.delete(sessionId);
}

export function getActiveAgentRun(sessionId: string): AgentRun | undefined {
  return activeRuns.get(sessionId)?.run;
}
/** Eski turun geç temizliği daha yeni bir run kaydını silmez. */
function clearActiveRun(sessionId: string, activityRunId: string): void {
  if (activeRuns.get(sessionId)?.activityRunId === activityRunId) {
    activeRuns.delete(sessionId);
  }
}

/**
 * Faz A — MCP bütçe uyarısının oturum başına tekrarını engeller.
 *
 * Aynı tur içinde birden çok kez (tool döngüsü, onay sonrası devam) ölçüm
 * yapılıyor; uyarı her seferinde terminale düşerse gürültü olur. Anahtar
 * `oturum + toplam token + eşik` — ölçüm **belirgin biçimde** değişirse
 * (sunucu eklendi/izin daraltıldı) uyarı yeniden gösterilir.
 */
const mcpBudgetNotified = new Map<string, string>();

function shouldNotifyMcpBudget(sessionId: string, noticeKey: string): boolean {
  if (mcpBudgetNotified.get(sessionId) === noticeKey) return false;
  mcpBudgetNotified.set(sessionId, noticeKey);
  return true;
}

/** Oturum kapanırken/sıfırlanırken uyarı hafızasını bırak (test + bellek). */
export function resetMcpBudgetNotice(sessionId?: string): void {
  if (sessionId) mcpBudgetNotified.delete(sessionId);
  else mcpBudgetNotified.clear();
}

/** Araç çıktısı önizlemesi (tek satır, uzun çıktı kırpılır). */
function previewOutput(out: string, limit = 220): string {
  const flat = stripAnsi(out).replace(/\s+/g, ' ').trim();
  if (flat.length === 0) return t('agent.previewEmpty');
  return flat.length > limit ? `${flat.slice(0, limit)}…` : flat;
}

/**
 * Faz 12 B.8 — ortak run olay işleyicisi.
 *
 * Hem yeni turda hem de **geri yüklenen** (restart sonrası) turda agent'ın
 * çıktısı aynı mesaj dizisine yazılmalı → tek yerden.
 *
 * v1.0: tool sonuçları kalıcı katmana `system` mesajı olarak yazıldığı için,
 * aradan sonra gelen metin **yeni bir assistant mesajına** yazılır. Böylece
 * nihai cevap transkripte araç çıktılarının ALTINDA görünür. Hedef yalnızca
 * son mesaj assistant değilse (yani bir tool sonucu araya girdiyse) yenilenir;
 * tur başına tek mesaja sabitlemek cevabı yukarıda tutuyordu.
 */
/** Akış ortası ağ hatasında kısmi çıktıyı geri almak için deneme görüntüsü. */
export interface RunAttemptSnapshot {
  targetId: string;
  content: string;
  reasoning?: string;
  toolCalls?: NonNullable<import('../types').Message['toolCalls']>;
  thinking?: NonNullable<import('../types').Message['thinking']>;
  /** Bu görüntü alındıktan sonra açılan assistant mesajları. */
  createdIds: string[];
}

export interface RunEventHandler {
  (e: AgentEvent): void;
  /** Tur sonunda içeriğin yazıldığı mesaj id'si (boş temizliği için). */
  targetId(): string;
  /** Faz 1: bekleyen metin/reasoning deltalarını hemen yazar. */
  flush(): void;
  /** Yeni bir API denemesi başlarken store durumunu kaydet. */
  snapshot(): RunAttemptSnapshot;
  /** Başarısız denemenin kısmi çıktısını geri al. */
  rollback(snap: RunAttemptSnapshot): void;
}

export function makeRunEventHandler(opts: {
  sessionId: string;
  assistantId: string;
  provider: Provider;
  model: string;
  callNames: Map<string, string>;
  emit: (line: AgentToolLine) => void;
  /** Agent aktivite şeridini aşama değişimlerine bağlar. */
  activity?: {
    runId: string;
    update: (patch: AgentActivityPatch) => void;
  };
  /** Faz 1: mesajları bir worker'a etiketle (takım çalışması). */
  agentId?: string;
  agentName?: string;
  runId?: string;
  /**
   * Koşunun kökü (istatistik `project` etiketi için). Çok-köklü çalışmada
   * açık kök değil, **oturumun kendi kökü** yazılır — usage kaydı turun
   * gerçekte çalıştığı projeyi taşısın.
   */
  workspaceRoot?: string;
  /**
   * Canlı tok/s sayacını bu handler beslesin mi? Varsayılan `true`.
   *
   * Takım worker'ları aynı oturum kimliğiyle çalışır ama canlı sayaç oturum
   * başına tektir — lead'in ölçümünü ezerlerdi. Worker handler'ları `false`
   * geçer (worker ilerlemesi `teamActivity` store'unda ayrıca izlenir).
   */
  live?: boolean;
}): RunEventHandler {
  const { sessionId, assistantId, provider, model, callNames, emit, activity } = opts;
  const live = opts.live !== false;
  const agentTag = {
    ...(opts.agentId ? { agentId: opts.agentId } : {}),
    ...(opts.agentName ? { agentName: opts.agentName } : {}),
    ...(opts.runId ? { runId: opts.runId } : {}),
  };
  const updateActivity = activity?.update;
  const store = useSessionStore.getState;
  /** P0.2: exec canlı çıktısı çağrı id'si başına birikir. */
  const streamBuf = new Map<string, string>();
  let targetId = assistantId;
  /** Deneme görüntüsü alındıktan sonra açılan mesajlar (rollback'da silinir). */
  let createdIds: string[] = [];

  // ── Ölçüm (stats ekranındaki ttft/latency/toolMs alanları) ──────────────
  // Her API adımı `turn_start` ile başlar; ilk metin/reasoning/araç çağrısı
  // anı TTFT'yi verir. `usage` adımın sonunda geldiği için gecikme = şimdi -
  // adım başı. Araç süreleri adımlar arasında geçen süredir; bir sonraki
  // adımın usage kaydına eklenir (kayıt başına toplam tool süresi).
  const nowMs = (): number =>
    typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? performance.now()
      : Date.now();
  let stepStartedAt = 0;
  let firstOutputAt = 0;
  const toolStartedAt = new Map<string, number>();
  let toolMsPending = 0;
  const markFirstOutput = () => {
    if (firstOutputAt === 0 && stepStartedAt > 0) firstOutputAt = nowMs();
  };

  /**
   * Son kalıcı mesaj assistant değilse (tool sonucu araya girdiyse) yeni bir
   * assistant mesajı açıp dizinin sonuna ekler; aksi halde aynı mesaja devam
   * eder. Böylece cevap parçalanmaz, ama araç çıktılarının üstünde de kalmaz.
   */
  const ensureTarget = () => {
    const msgs = store().sessions.find((s) => s.id === sessionId)?.messages ?? [];
    const last = msgs[msgs.length - 1];
    if (last?.id === targetId && last.role === 'assistant') return;
    const id = createId();
    store().addMessage(sessionId, {
      id,
      role: 'assistant',
      content: '',
      timestamp: Date.now(),
      model,
      provider,
      ...agentTag,
    });
    createdIds.push(id);
    targetId = id;
  };

  // Faz 1: token başına store yazımı yerine 40 ms'lik pencerede birleştir.
  const batcher = createDeltaBatcher((text, reasoning) => {
    if (text) {
      ensureTarget();
      store().appendToMessage(sessionId, targetId, text);
    }
    if (reasoning) {
      try {
        ensureTarget();
        store().appendReasoning(sessionId, targetId, reasoning);
      } catch {
        // store hatası akışı durdurmaz
      }
    }
  });
  // Faz 3: araç başına son canlı çıktı satırı; pencerede birleştirilir.
  const pendingToolLines = new Map<string, AgentToolLine>();
  let toolTimer: ReturnType<typeof setTimeout> | null = null;

  const clearToolTimer = () => {
    if (toolTimer !== null) {
      clearTimeout(toolTimer);
      toolTimer = null;
    }
  };

  const flushToolLines = () => {
    clearToolTimer();
    if (pendingToolLines.size === 0) return;
    const lines = [...pendingToolLines.values()];
    pendingToolLines.clear();
    for (const line of lines) emit(line);
  };

  const scheduleToolFlush = () => {
    if (toolTimer !== null) return;
    toolTimer = setTimeout(() => {
      toolTimer = null;
      flushToolLines();
    }, TOOL_LINE_FLUSH_MS);
  };

  /**
   * Usage kayıtları tur sonuna ertelenir: başarısız bir denemenin token
   * kayıtları rollback'de atılır, aksi halde maliyet tablosu şişer.
   */
  const pendingUsage: Array<Parameters<typeof appendUsageEvent>[0]> = [];
  const flushUsage = () => {
    if (pendingUsage.length === 0) return;
    for (const ev of pendingUsage.splice(0)) void appendUsageEvent(ev);
  };

  const snapshot = (): RunAttemptSnapshot => {
    const msgs = store().sessions.find((s) => s.id === sessionId)?.messages ?? [];
    const target = msgs.find((m) => m.id === targetId);
    createdIds = [];
    return {
      targetId,
      content: target?.content ?? '',
      ...(target?.reasoning !== undefined ? { reasoning: target.reasoning } : {}),
      ...(target?.toolCalls !== undefined ? { toolCalls: target.toolCalls } : {}),
      ...(target?.thinking !== undefined ? { thinking: target.thinking } : {}),
      createdIds: [],
    };
  };

  const rollback = (snap: RunAttemptSnapshot) => {
    // Önce bekleyen 40 ms'lik deltaları at; yoksa rollback'den sonra yazılır.
    batcher.cancel();
    clearToolTimer();
    pendingToolLines.clear();
    streamBuf.clear();
    pendingUsage.length = 0;
    toolStartedAt.clear();
    toolMsPending = 0;
    // Retry: canlı sayaç yeni denemenin başından itibaren ölçmeli.
    if (live) {
      beginLiveUsage(
        sessionId,
        inputSeedOf(store().sessions.find((s) => s.id === sessionId)?.messages ?? []),
      );
    }
    for (const id of createdIds) {
      if (id !== snap.targetId) store().removeMessage(sessionId, id);
    }
    createdIds = [];
    store().restoreMessageSnapshot(sessionId, snap.targetId, {
      content: snap.content,
      ...(snap.reasoning !== undefined ? { reasoning: snap.reasoning } : {}),
      ...(snap.toolCalls !== undefined ? { toolCalls: snap.toolCalls } : {}),
      ...(snap.thinking !== undefined ? { thinking: snap.thinking } : {}),
    });
    targetId = snap.targetId;
  };

  return Object.assign(
    (e: AgentEvent) => {
      // Araç/sınır olayları çıktı sırasını değiştirir: önce bekleyen metni yaz.
      if (e.k !== 'text' && e.k !== 'reasoning') batcher.flush();
      // Canlı araç çıktısı dışındaki her olay bekleyen kart güncellemesini
      // hemen yazar (araç sonucu/sıra değişimi beklemez).
      if (e.k !== 'tool_stream') flushToolLines();
      if (e.k === 'turn_start') {
        stepStartedAt = nowMs();
        firstOutputAt = 0;
        // Yeni adım: canlı sayaç o adım için sıfırlanır (girdi tohumu = son
        // gerçek isteğin input'u; usage gelince mutabakat tazeler).
        const liveSeed = live
          ? inputSeedOf(store().sessions.find((s) => s.id === sessionId)?.messages ?? [])
          : 0;
        if (live) beginLiveUsage(sessionId, liveSeed);
        updateActivity?.({ phase: 'thinking', tool: null, retry: null });
      } else if (e.k === 'text' && e.delta) {
        markFirstOutput();
        updateActivity?.({ phase: 'writing' });
        batcher.pushText(e.delta);
        if (live) pushLiveText(sessionId, e.delta);
      } else if (e.k === 'reasoning' && e.delta) {
        markFirstOutput();
        updateActivity?.({ phase: 'thinking' });
        batcher.pushReasoning(e.delta);
        if (live) pushLiveReasoning(sessionId, e.delta);
      } else if (e.k === 'thinking' && e.blocks.length > 0) {
        updateActivity?.({ phase: 'thinking' });
        try {
          ensureTarget();
          store().setAssistantThinking(sessionId, targetId, e.blocks);
        } catch {
          // yoksay
        }
      } else if (e.k === 'notice') {
        // Adım sınırı / kapanış turu gibi durumları terminalde görünür kıl.
        emit({ type: 'warn', content: e.text });
      } else if (e.k === 'usage_progress') {
        // Akış sırasındaki ara kullanım (ör. Anthropic message_start girdisi):
        // yalnız canlı sayaç mutabakatı — stats kaydı/bağlam yazımı adım sonu
        // `usage` olayında yapılır (çift kayıt olmasın).
        if (live) {
          reconcileLiveUsage(sessionId, {
            input: e.usage.input,
            output: e.usage.output,
            ...(e.usage.reasoning !== undefined ? { reasoning: e.usage.reasoning } : {}),
          });
        }
      } else if (e.k === 'usage') {
        // Adımın gerçek kullanımı: canlı sayaç tahmini mutabakata döner.
        if (live) {
          reconcileLiveUsage(sessionId, {
            input: e.usage.input,
            output: e.usage.output,
            ...(e.usage.reasoning !== undefined ? { reasoning: e.usage.reasoning } : {}),
          });
        }
        try {
          // Metin/araç çağrısı hedefi zaten açtı; usage yeni mesaj açmaz
          // (resolve akışında boş placeholder kalmasın).
          store().setMessageLastRequest(sessionId, targetId, {
            input: e.usage.input,
            output: e.usage.output,
          });
        } catch {
          // yoksay
        }
        // v0.2.3: her API adımı için usage_events kaydı (stats ekranı).
        try {
          const finishedAt = nowMs();
          const latencyMs =
            stepStartedAt > 0 ? Math.max(0, Math.round(finishedAt - stepStartedAt)) : 0;
          const ttftMs =
            stepStartedAt > 0 && firstOutputAt > 0
              ? Math.max(0, Math.round(firstOutputAt - stepStartedAt))
              : 0;
          const toolMs = Math.round(toolMsPending);
          toolMsPending = 0;
          const settings = useSettingsStore.getState();
          const price = settings.prices[model];
          // Çok-köklü çalışma: turun kökü açık workspace değil, oturumun
          // köküdür → istatistik satırı gerçek projeyi taşır.
          const ws = useWorkspaceStore.getState();
          const runRoot = opts.workspaceRoot || ws.root;
          const project = runRoot ? labelOfRoot(runRoot) : undefined;
          pendingUsage.push({
            id: createId(),
            ts: Date.now(),
            sessionId,
            provider,
            model,
            ...(project ? { project } : {}),
            // C4: worker usage'ı kendi ajan kimliğiyle yazılır (lead = 'lead').
            agentId: opts.agentId ?? 'lead',
            inputTokens: e.usage.input ?? 0,
            outputTokens: e.usage.output ?? 0,
            reasoningTokens: e.usage.reasoning ?? 0,
            cacheReadTokens: e.usage.cacheRead ?? 0,
            cacheWriteTokens: e.usage.cacheWrite ?? 0,
            latencyMs,
            ttftMs,
            status: 'ok',
            costUsd: price ? costForTokens(e.usage, price) : 0,
            estimated: price ? 0 : 1,
            toolMs,
          });
        } catch {
          // stats kaydı akışı durdurmaz
        }
      } else if (e.k === 'done') {
        updateActivity?.({ phase: 'finalizing', tool: null });
        if (e.usage) {
          // Tur toplamı: canlı sayaç son gerçek değerle kapanır.
          if (live) {
            reconcileLiveUsage(sessionId, {
              input: e.usage.input,
              output: e.usage.output,
              ...(e.usage.reasoning !== undefined ? { reasoning: e.usage.reasoning } : {}),
            });
          }
          try {
            store().setMessageUsage(sessionId, targetId, e.usage);
          } catch {
            // yoksay
          }
        }
      } else if (e.k === 'tool_call') {
        markFirstOutput();
        toolStartedAt.set(String(e.call.id), nowMs());
        const toolName = String(e.call.name);
        callNames.set(e.call.id, toolName);
        streamBuf.delete(e.call.id);
        updateActivity?.({
          phase: 'tool',
          tool: {
            id: String(e.call.id),
            name: toolName,
            target: toolTarget(toolName, e.call.args as Record<string, unknown>),
          },
          retry: null,
        });
        try {
          ensureTarget();
          store().appendToolCalls(sessionId, targetId, [
            {
              id: e.call.id,
              name: String(e.call.name),
              args: e.call.args as Record<string, unknown>,
              ts: Date.now(),
            },
          ]);
        } catch {
          // store hatası akışı durdurmaz
        }
        emit({
          type: 'sys',
          content: `/// tool ▸ ${e.call.name} ${JSON.stringify(e.call.args).slice(0, 160)}`,
          tool: {
            id: String(e.call.id),
            name: String(e.call.name),
            args: previewArgs(e.call.args as Record<string, unknown>),
            target: toolTarget(String(e.call.name), e.call.args as Record<string, unknown>),
            status: 'run',
          },
        });
      } else if (e.k === 'tool_stream') {
        updateActivity?.({ phase: 'tool' });
        // P0.2: aynı tool id'siyle birleşen canlı çıktı. Terminal.tsx kartı
        // id üzerinden upsert eder; burada kümülatif metni taşırız.
        const toolName = callNames.get(e.id) ?? 'exec';
        const next = `${streamBuf.get(e.id) ?? ''}${e.data}`.slice(-8000);
        streamBuf.set(e.id, next);
        // Faz 3: parça başına App güncellemesi yerine pencere sonunda tek satır.
        pendingToolLines.set(String(e.id), {
          type: 'sys',
          content: `/// tool ▸ ${toolName}`,
          tool: {
            id: String(e.id),
            name: toolName,
            args: '',
            status: 'run',
            output: next,
          },
        });
        scheduleToolFlush();
      } else if (e.k === 'tool_preview') {
        emit({
          type: 'sys',
          content: `/// ${t('tool.output')} (${e.id.slice(0, 8)}):\n${normalizeOutput(e.output).slice(0, 800)}`,
        });
      } else if (e.k === 'tool_result') {
        updateActivity?.({ phase: 'finalizing', tool: null });
        const toolStart = toolStartedAt.get(String(e.id));
        if (toolStart !== undefined) {
          toolMsPending += Math.max(0, nowMs() - toolStart);
          toolStartedAt.delete(String(e.id));
        }
        const toolName = callNames.get(e.id);
        streamBuf.delete(e.id);
        try {
          store().addToolMessages(sessionId, [
            {
              role: 'system',
              content: e.output,
              toolCallId: e.id,
              ...(toolName ? { toolName } : {}),
              isError: !e.ok,
              ...agentTag,
            },
          ]);
        } catch {
          // yoksay
        }
        if (toolName) {
          // Yapılandırılmış araç kartı (çağrı + sonuç tek kartta birleşir).
          emit({
            type: e.ok ? 'sys' : 'err',
            content: e.ok
              ? `▸ ${toolName}: ${previewOutput(e.output)}`
              : t('agent.toolFailed', {
                  tool: `${e.id.slice(0, 8)}: ${normalizeOutput(e.output).slice(0, 300)}`,
                }),
            tool: {
              id: String(e.id),
              name: toolName,
              args: '',
              status: e.ok ? 'ok' : 'err',
              output: e.output,
            },
          });
        } else if (!e.ok) {
          emit({
            type: 'err',
            content: t('agent.toolFailed', {
              tool: `${e.id.slice(0, 8)}: ${normalizeOutput(e.output).slice(0, 300)}`,
            }),
          });
        }
      }
    },
    {
      targetId: () => targetId,
      flush: () => {
        batcher.flush();
        flushToolLines();
        flushUsage();
      },
      snapshot,
      rollback,
    },
  );
}

/**
 * Tur boyunca açılan boş asistan mesajlarını temizler. `onlyIds` verilirse
 * yalnızca o turun mesajlarına bakılır; verilmezse oturumdaki tüm boş asistan
 * mesajları temizlenir (onay akışı sonrası kalıntılar için).
 * `true` dönerse hiç görünür içerik üretilmemiş demektir.
 */
export function cleanBlankAssistantMessages(sessionId: string, onlyIds?: string[]): boolean {
  const store = useSessionStore.getState;
  const msgs = store().sessions.find((s) => s.id === sessionId)?.messages ?? [];
  let allBlank = true;
  for (const m of msgs) {
    if (m.role !== 'assistant') continue;
    if (onlyIds && !onlyIds.includes(m.id)) continue;
    if (!isBlankAssistantMessage(m)) {
      allBlank = false;
      continue;
    }
    store().removeMessage(sessionId, m.id);
  }
  return allBlank;
}

/**
 * Oturumun **o anki** agent modu (Bölüm 8).
 *
 * Gönderim akışı `session` nesnesini başta alıp uzun compaction/repo-context
 * hazırlığı yapıyor; bu sırada mod değişebiliyor (programatik çağrı, restore,
 * başka giriş noktası). Mod kararı store'un taze halinden okunur ve bozuk
 * kayıt (`'PLAN '` gibi) normalize edilir; alan yoksa `build`.
 */
export function readAgentModeForSession(sessionId: string): AgentMode {
  const fresh = useSessionStore.getState().sessions.find((s) => s.id === sessionId)?.agentMode;
  return normalizeAgentMode(fresh, 'build') ?? 'build';
}

/**
 * Canlı komut kademesi okuyucu (agent `getCommandPolicy` bağlantısı).
 *
 * Her araç kararında çağrılır → kullanıcı koşan tur sırasında kademeyi
 * daralttığında (ör. `off`) bir sonraki `exec` çağrısı **anında** engellenir;
 * restart ya da yeni oturum gerekmez. Store her zaman erişilebilir olduğu
 * için modül seviyesinde tanımlanır (worker/lead/restore aynı okuyucuyu kullanır).
 */
export function liveCommandPolicy(): CommandPolicy {
  return normalizeCommandPolicy(useSettingsStore.getState().commandPolicy);
}

/**
 * Agent'lı gönderim (Faz 1: duraklatılabilir run + kalıcı onay).
 * Sözleşme useStream ile aynı: başarı/abort -> null, hata -> err satırı.
 */
export function useAgent() {
  const t = useT();
  /**
   * Oturum başına iptal denetleyicisi.
   * Oturumlar paralel çalışabildiği için tek bir `abortRef` yeterli değil —
   * aksi halde 2. oturumda durdurma 1. oturumun akışını da kesiyordu.
   */
  const abortRef = useRef<
    Map<string, { controller: AbortController; sessionId: string; activityRunId: string }>
  >(new Map());

  /**
   * `sessionId` verilirse YALNIZ o oturumun akışı durur; verilmezse tüm
   * oturumlar durdurulur (uygulama kapanırken / global iptal).
   */
  const abort = useCallback((sessionId?: string) => {
    const activityStore = useAgentActivityStore.getState();
    const sessionStore = useSessionStore.getState();
    // Faz 1: takım worker'ları da aynı iptalden etkilenir. Üst run'ın sinyali
    // zaten worker'lara bağlıdır; burada ayrıca UI durumu kapatılır.
    if (sessionId != null) abortTeamRunsForSession(sessionId);
    else abortAllTeamRuns();
    // Faz 2: yazma kilidi. Tek oturum durdurulurken o oturumun sahipliğindeki
    // ve bekleyen kilitleri düşer; aynı kökte çalışan diğer oturumlar korunur
    // (global temizlik yalnız toplu durdurmada/çıkışta).
    if (sessionId != null) cancelWriteLocksForSession(sessionId);
    else resetWriteLocks();
    const targets =
      sessionId != null
        ? [sessionId]
        : [...new Set([...abortRef.current.keys(), ...activeRuns.keys()])];
    for (const id of targets) {
      const current = abortRef.current.get(id);
      current?.controller.abort();
      // Hazırlık aşamasındaki henüz kayıt edilmemiş run da sahibine doğru temizlenir.
      if (current) {
        activityStore.end(current.sessionId, current.activityRunId);
      }
      const active = activeRuns.get(id);
      if (active) {
        active.run.abort();
        activityStore.end(id, active.activityRunId);
        activeRuns.delete(id);
      }
      abortRef.current.delete(id);
      sessionStore.setStreaming(id, false);
      // İptal: canlı sayaç son değeri yayımlar ve kısa süre sonra düşer.
      endLiveUsage(id);
    }
  }, []);

  const sendAgent = useCallback(
    async (
      text: string,
      onToolLine?: (line: AgentToolLine) => void,
      images?: string[],
      /**
       * `agentId` verilmezse lead'in bekleyen listesi olarak **değiştirilir**.
       * Verilirse (worker onayı) kartlar o ajan etiketiyle mevcut bekleyenlere
       * **eklenir** — aynı oturumda başka worker'ların kartları silinmesin.
       */
      onPending?: (pending: ToolCall[], agentId?: string) => void,
      /** Retry başlarken bilgi, tur bitince `null`. */
      onRetry?: (info: RetryInfo | null) => void,
    ): Promise<string | null> => {
      const trimmed = text.trim();
      if (!trimmed && (!images || images.length === 0)) return null;

      let session = useSessionStore.getState().getActiveSession();
      if (!session) session = useSessionStore.getState().createSession();
      const sessionId = session.id;
      // Akış kontrolü OTURUM bazlıdır: başka bir konuşma akıyorsa bu
      // konuşma yine başlatılabilir (yalnız aynı oturum kilitli).
      if (useSessionStore.getState().isStreamingFor(sessionId)) return null;
      // Aynı oturumda onay bekleyen/çalışan bir run varsa yeni tur başlatma.
      // Bu, restore sonrası aynı oturumda iki run'ın birbirinin durumunu
      // ezip aktivite `runId` eşleşmesini bozmasını engeller.
      if (activeRuns.has(sessionId)) return null;
      // Faz 1: önceki turdan kalan tamamlanmış worker rozetlerini temizle.
      useTeamActivityStore.getState().pruneFinished(sessionId);
      const store = useSessionStore.getState;
      const settings = useSettingsStore.getState();
      const ws = useWorkspaceStore.getState();

      // Çok-köklü çalışma: koşu **oturumun kendi kapsamında** çalışır; açık
      // klasör (aktif görünüm) değişse bile tur kendi kökünde sürer. Klasörsüz
      // (eski) oturumlar açık kökle çalışmaya devam eder.
      const runRoot = runRootForSession(session, ws.root);
      if (!runRoot) {
        return t('agent.noWorkspace');
      }
      // Faz 1 (Harness): özel uç (OpenAI-uyumlu proxy) artık agent modunda da
      // çalışır — ortak ProviderTarget çözümlemesiyle aynı yol.
      const activeEndpoint = settings.activeEndpointId
        ? (settings.customEndpoints.find((e) => e.id === settings.activeEndpointId) ?? null)
        : null;
      const providerName: Provider = session.provider ?? settings.currentProvider;
      let model = session.model || settings.currentModel;
      if (activeEndpoint) {
        if (activeEndpoint.models.length > 0 && !activeEndpoint.models.includes(model)) {
          model = activeEndpoint.models[0];
        }
        const endpointKey = settings.customSecrets[activeEndpoint.id] ?? '';
        if (!endpointKey.trim()) return t('errors.apiKeyMissing');
      } else {
        if (!supportsTools(providerName, model, settings.customModels)) {
          return t('agent.errNoTools', {
            provider: providerName,
            model,
            providers: PROVIDER_IDS.join('|'),
          });
        }
        if (settings.disabledProviders.includes(providerName)) {
          return (
            providerDisabledMessage(providerName, settings.disabledProviders) ??
            t('agent.errNoApiKey')
          );
        }
        const preKey = apiKeyFor(providerName, settings.apiKeys);
        if (providerNeedsKey(providerName) && !preKey.trim()) {
          return t('agent.errNoApiKey');
        }
      }
      const apiKey = activeEndpoint
        ? (settings.customSecrets[activeEndpoint.id] ?? '')
        : apiKeyFor(providerName, settings.apiKeys);

      const userId = createId();
      const assistantId = createId();
      const now = Date.now();
      const runId = createId();
      const activityStore = useAgentActivityStore.getState();
      activityStore.begin(sessionId, runId);
      // Faz 10: görseller bellekte referans olarak tutulur (data URL değil).
      const storedImages = images && images.length > 0 ? await refImagesAsync(images) : undefined;
      store().setStreaming(sessionId, true);
      store().addMessage(sessionId, {
        id: userId,
        role: 'user',
        content: trimmed,
        timestamp: now,
        model,
        provider: providerName,
        ...(storedImages && storedImages.length > 0 ? { images: storedImages } : {}),
      });
      store().addMessage(sessionId, {
        id: assistantId,
        role: 'assistant',
        content: '',
        timestamp: now,
        model,
        provider: providerName,
        // Faz 1: koordinatör mesajları da etiketlenir; worker mesajlarından
        // ayırt edilebilsin (turn gruplama agentId değişiminde bölünür).
        agentId: 'lead',
        runId,
      });

      // Faz 7: compaction hafızası varsa geçmiş = "özet + o özetten sonraki mesajlar".
      // (Aynı özet her turda yeniden yapılmaz.)
      const sessionMessages =
        useSessionStore.getState().sessions.find((s) => s.id === sessionId)?.messages ?? [];
      const rawHistory = buildAgentHistory(sessionMessages, assistantId);
      // Faz 12 B.6: bellekte yoksa oturumdaki kalıcı kopya (restart sonrası).
      const memo = resolveMemo<AgentHistoryItem>(sessionId, session.compaction);
      const history: AgentHistoryItem[] = applyMemo(memo, rawHistory);
      const ctrl = new AbortController();
      abortRef.current.set(sessionId, { controller: ctrl, sessionId, activityRunId: runId });
      const callNames = new Map<string, string>();
      const emit = (line: AgentToolLine) => onToolLine?.(line);
      const updateActivity = (patch: AgentActivityPatch) => {
        useAgentActivityStore.getState().update(sessionId, runId, patch);
      };
      const handler = makeRunEventHandler({
        sessionId,
        assistantId,
        provider: providerName,
        model,
        callNames,
        emit,
        activity: { runId, update: updateActivity },
        agentId: 'lead',
        runId,
        workspaceRoot: runRoot,
      });
      registerRunHandler(sessionId, handler);
      /**
       * Tur boyunca açılan (boş kalmış) assistant mesajlarını temizler.
       * `toolCalls` taşıyan mesaj silinmez — tool sonuç eşleşmesi bozulmasın.
       * `true` dönerse tur hiç metin üretmemiş demektir.
       */
      const cleanEmptyAssistant = (): boolean =>
        cleanBlankAssistantMessages(sessionId, [assistantId, handler.targetId()]);

      try {
        // Faz 5: MCP bağlamı + araçları (düşen sunucu sessizce atlanır).
        configureMcp({
          servers: settings.mcpServers,
          secrets: settings.mcpSecrets,
          root: runRoot,
          timeoutMs: settings.mcpTimeoutMs,
        });
        /**
         * Faz 7 (P0-A) — istek öncesi hazırlık PARALEL.
         *
         * MCP araç listesi (stdio sunucu spawn/initialize olabilir) ile repo
         * bağlamı (list_tree + batch read_file + memory) birbirinden bağımsız
         * ama eskiden sırayla bekleniyordu → ilk token gecikiyordu. İkisi aynı
         * anda koşar. MCP bütçe ölçümü de artık ikinci bir tur atmaz
         * (`mcpBudgetSnapshot` havuzu okur, await yok).
         */
        const mcpPromise = (async (): Promise<ToolDefinition[]> => {
          try {
            const tools = await mcpToolsForAgent(runRoot);
            if (settings.mcpServers.some((s) => s.enabled) && tools.length === 0) {
              emit({ type: 'warn', content: t('agent.mcpUnreachable') });
            } else if (tools.length > 0) {
              // Faz A: tool şemaları bağlamın görünmez parçası — kaç token
              // yediğini ölçüp eşik aşılırsa kullanıcıya söyle (kesme yok).
              try {
                const budget = mcpBudgetSnapshot(runRoot);
                const notice = mcpBudgetNotice(budget, windowFor(model, settings.customModels));
                if (notice && shouldNotifyMcpBudget(sessionId, notice)) {
                  emit({ type: 'warn', content: notice });
                }
              } catch {
                // Ölçüm başarısızsa agent yine çalışır.
              }
            }
            return tools;
          } catch {
            return [];
          }
        })();
        const repoPromise = (async (): Promise<string> => {
          // Faz 9 P9.1–P9.3: repo bağlamı (harita + AGENTS.md/README + kalıcı hafıza).
          // Önbellekli: aynı workspace'te her turda yeniden hazırlanmaz.
          try {
            const repoCtx = await buildRepoContext(runRoot, {
              model,
              customModels: settings.customModels,
            });
            if (repoCtx.error) {
              emit({
                type: 'warn',
                content: t('agent.repoContextFailed', { message: repoCtx.error.slice(0, 160) }),
              });
            }
            return repoCtx.text;
          } catch {
            // Bağlam hazırlanamazsa agent yine çalışır (tool keşfi ile).
            return '';
          }
        })();
        // Faz 2: gönderim öncesi otomatik compaction (user mesajı tura dahil).
        let effHistory = history;
        try {
          const limit = compactionLimitFor(model, settings.customModels);
          // Faz D: son isteğin gerçek bağlam boyutu (varsa) kararı da etkiler.
          // `approxHistoryTokens` chars/4 tahminidir; gerçek usage ile
          // çelişirse göstergeyle aynı kaynak (max) kullanılır.
          const actualTokens = lastRequestTokens(sessionMessages);
          if (shouldCompact(history, limit, actualTokens)) {
            const cfg = summarizerConfig({
              currentProvider: providerName,
              currentModel: model,
              summarizerProvider: settings.summarizerProvider,
              summarizerModel: settings.summarizerModel,
              apiKeys: settings.apiKeys,
              customModels: settings.customModels,
              baseUrlOverride: settings.baseUrlOverride,
            });
            if (cfg) {
              const compacted = await compactHistory({
                history,
                budget: limit,
                actualTokens,
                summarize: makeSummarizeFn(cfg),
              });
              if (compacted !== history) {
                effHistory = compacted;
                // Hafızaya yaz: sonraki turlarda aynı özet tekrar yapılmaz.
                // Faz 9 P9.5: kesim id tabanlı olsun (zaman damgası riski).
                const memoForm = {
                  at: Date.now(),
                  items: compacted,
                  coveredIds: history
                    .map((h) => h.id)
                    .filter((x): x is string => typeof x === 'string'),
                };
                setMemo(sessionId, memoForm.at, compacted, {
                  coveredIds: memoForm.coveredIds,
                });
                // Faz 12 B.6: özet oturuma kalıcı yazılır (restart sonrası tekrar özetlenmez).
                store().setCompaction(sessionId, memoToPersisted(memoForm));
                emit({ type: 'sys', content: t('agent.compacted') });
              }
            }
          }
        } catch {
          effHistory = history;
        }
        // Faz 7 denetimi: kullanıcı mesajı oturum geçmişinde **zaten var**
        // (buildAgentHistory son mesaj olarak alır) — ikinci kez eklenmiyor.
        const historyWithUser = effHistory;
        // Faz 3: aktif todo listesi system prompt'a eklenir.
        // Bölüm 5: durum, compaction/kesmeden etkilenmeyen **tam oturum**
        // mesajlarından türetilir (özet mesajı eski `plan`/`todo` çağrılarını
        // taşımaz → liste kayboluyordu). Aynı durum agent'a `todoSeed` olarak
        // verilir; `todo` aracı sıkıştırılmış geçmişten türetirken tohumu
        // başlangıç alır.
        const todoSeed = deriveTodoState(sessionMessages);
        const todoState = todoSeed;
        const todoBlock =
          todoState.items.length > 0
            ? `\n[todo]\n${todoState.items.map((t) => `${t.done ? '[x]' : '[ ]'} ${t.id} ${t.text}`).join('\n')}`
            : '';
        // Faz 7 (P0-A): MCP + repo bağlamı yukarıda paralel başlatıldı; ikisini
        // de burada topla (compaction araya girdiyse bekleme zaten bitti).
        const [extraTools, projectBlock] = await Promise.all([mcpPromise, repoPromise]);
        if (ctrl.signal.aborted) {
          cleanEmptyAssistant();
          return null;
        }
        // Bölüm 8: mod, gönderimin başındaki `session` kopyasından değil,
        // store'un **o anki** halinden okunur. Araya giren uzun compaction /
        // repo-context hazırlığı sırasında mod değişirse (programatik yol,
        // restore veya başka bir giriş noktası) eski mod kullanılmasın.
        const mode = readAgentModeForSession(sessionId);
        const reportAgentRetry = (info: RetryInfo | null) => {
          if (info) {
            updateActivity({
              phase: 'retrying',
              tool: null,
              retry: {
                attempt: info.nextAttempt,
                maxAttempts: info.maxAttempts,
                delayMs: info.delayMs,
              },
            });
          } else {
            updateActivity({ phase: 'thinking', retry: null });
          }
          onRetry?.(info);
        };
        // ── Faz 1: takım worker'ları ─────────────────────────────────────
        // Profiller oturumdan gelir; agent başına farklı provider/model.
        // Worker'lar üst run'ın tool çağrısı içinde paralel çalışır ve kendi
        // assistant mesajlarına (`agentId` etiketli) yazar.
        const teamSpec = normalizeTeamSpec(session.team);
        const teamProfiles = teamSpec?.profiles ?? [];
        const baseWorkerPrompt = session.systemPrompt || settings.systemPrompt || '';
        /**
         * Koşu kökünün onay modu (türetilmiş). `ws.approvalMode` **canlı açık
         * kapsamın** modudur — başka kökte koşan tur için yanlış onay modu
         * uygulanırdı; `approvalModeByScope` + `runRoot` tek doğruluk kaynağı.
         */
        const runApprovalMode = deriveApprovalMode(ws.approvalModeByScope ?? {}, runRoot);

        const budgetLimits = normalizeTeamBudgetLimits({
          maxTokens: settings.teamBudgetTokens,
          maxCostUsd: settings.teamBudgetUsd,
        });
        const teamBudget =
          budgetLimits.maxTokens !== undefined || budgetLimits.maxCostUsd !== undefined
            ? createTeamBudgetTracker(budgetLimits)
            : undefined;
        const teamRunner = makeTeamRunner({
          sessionId,
          runRoot,
          runApprovalMode,
          teamSpec,
          settings,
          baseWorkerPrompt,
          projectBlock,
          onToolLine,
          onPending,
          teamAbortControllers,
          workerApprovalGate,
          ...(teamBudget ? { teamBudget } : {}),
          makeRunEventHandler,
          cleanBlankAssistantMessages,
        });
        const { runTeamWorker, mergeTeamWorker } = teamRunner;
        // Verifier tur sayacı lead run'ı boyunca paylaşılır (yeni turda sıfırlanır).
        const verifierRounds = { used: 0 };
        const teamDeps =
          teamProfiles.length > 0
            ? {
                profiles: teamProfiles,
                runWorker: runTeamWorker,
                isolation: teamSpec?.isolation,
                mergeWorker: teamSpec?.isolation === 'worktree' ? mergeTeamWorker : undefined,
                verifierRounds,
                // D1: delegasyon görevleri/sonuçları kalıcı günlükte.
                journal: delegationJournalStore,
                ...(teamBudget ? { budget: teamBudget } : {}),
              }
            : undefined;
        const roster = teamRosterPrompt(teamProfiles, teamSpec?.isolation ?? 'shared');
        const teamTaskCtx: TeamTaskContext = {
          load: () =>
            useSessionStore.getState().sessions.find((x) => x.id === sessionId)?.teamTasks ?? [],
          save: (tasks) => useSessionStore.getState().setTeamTasks(sessionId, tasks),
          agentIds: teamProfiles.map((p) => p.id),
        };
        const taskBlock = teamTasksPrompt(normalizeTeamTasks(session.teamTasks));
        const run = createAgentRun(historyWithUser, {
          provider: providerName,
          apiKey,
          model,
          agentMode: mode,
          // Compaction sonrası görev listesi kaybolmasın (bkz. TODO bölüm 5).
          todoSeed,
          systemPrompt:
            [
              session.systemPrompt || settings.systemPrompt || '',
              getModePrompt(mode),
              // Faz 8 L5: skill talimatları modele ulaşır (önceden
              // `skillsPrompt` hiç çağrılmıyordu).
              // Faz 12: yalnızca mesajda `@isim` ile çağrılan skill'ler —
              // eskiden tümü eklenirdi (token maliyeti + kontrolsüzlük).
              skillsPrompt(skillTokens(text)),
              // Faz 1: takım listesi + delegasyon talimatı.
              roster,
              // P1: paylaşılan görev panosu (görevler + bağımlılıklar).
              taskBlock,
              // Faz 9: proje haritası + anahtar dosyalar + kalıcı notlar.
              projectBlock,
              `[workspace:${labelOfRoot(runRoot)}]${todoBlock}`,
            ]
              .filter(Boolean)
              .join('\n')
              .trim() || undefined,
          // Faz 1: takım tanımlıysa `delegate` aracı sunulur.
          ...(teamDeps ? { team: teamDeps, teamTasks: teamTaskCtx } : {}),
          ...(teamBudget ? { budget: teamBudget, price: settings.prices[model] } : {}),
          agentId: 'lead',
          runId,
          // Faz 2: yazma kilidi sahibi/kuyruk etiketi + oturum bazlı iptal.
          sessionId,
          workspaceRoot: runRoot,
          // Faz 1 (Harness): özel taban URL (proxy) agent isteğine geçirilir.
          ...(activeEndpoint
            ? {
                baseUrl: activeEndpoint.baseUrl,
                streamProvider: buildCustomProvider(activeEndpoint),
              }
            : settings.baseUrlOverride[providerName]?.trim()
              ? { baseUrl: settings.baseUrlOverride[providerName]?.trim() }
              : {}),
          approvalMode: runApprovalMode,
          signal: ctrl.signal,
          params: settings.modelParams[model],
          thinkingLevel: resolveThinkingLevel(
            getModel(model, settings.customModels),
            session.thinkingLevel,
            settings,
          ),
          thinkingBudgets: settings.thinkingBudgets,
          registry: resolveModels(settings.customModels),
          // Faz 11: prompt cache (agent döngüsünde en çok kazanç burada).
          ...(settings.cachePrompts !== false
            ? { cachePrompts: true, promptCacheKey: promptCacheKey(sessionId, model) }
            : {}),
          extraTools,
          extraAllow: parseCustomAllowList(settings.customAllowList),
          // Canlı kademe: kullanıcı koşan turda kademeyi daraltırsa bir sonraki
          // komut çağrısı anında engellenir (restart gerekmez).
          getCommandPolicy: liveCommandPolicy,
          execTimeoutMs: settings.execTimeoutMs,
          maxSteps: settings.agentMaxSteps,
          // Faz 8 L1: alt-agent kendi compaction'ı için özetleyici (yoksa kısaltma).
          summarize: async (transcript: string) => {
            const cfg = summarizerConfig({
              currentProvider: providerName,
              currentModel: model,
              summarizerProvider: settings.summarizerProvider,
              summarizerModel: settings.summarizerModel,
              apiKeys: settings.apiKeys,
              customModels: settings.customModels,
              baseUrlOverride: settings.baseUrlOverride,
            });
            if (!cfg) return transcript.slice(0, 1200);
            return makeSummarizeFn(cfg)(transcript);
          },
          ...(settings.auditEnabled ? { auditSessionId: sessionId } : {}),
          onRetry: reportAgentRetry,
          // Akış ortası ağ hatasında kısmi çıktıyı geri alıp turu yeniden dener.
          onAttemptStart: () => handler.snapshot(),
          onAttemptRollback: (snap) => handler.rollback(snap as RunAttemptSnapshot),
          onEvent: handler,
        });
        activeRuns.set(sessionId, { run, activityRunId: runId });
        const runStartedAt = Date.now();
        logInfo('agent.run.start', {
          provider: providerName,
          model,
          mode,
          messages: historyWithUser.length,
        });
        const result = await run.step();
        // Faz 1: tur bitiminde kuyruktaki son deltalar (cleanup'tan önce).
        handler.flush();
        if (result.kind === 'needs-approval') {
          // Onay beklenirken üretim yok: canlı hız ölçümü durdurulur (onay
          // sonrası yeni adım `turn_start` ile sayacı yeniden başlatır).
          endLiveUsage(sessionId);
          const pendingCall = result.pending[0];
          updateActivity({
            phase: 'awaiting_approval',
            tool: pendingCall
              ? {
                  id: String(pendingCall.id),
                  name: String(pendingCall.name),
                  target: toolTarget(
                    String(pendingCall.name),
                    pendingCall.args as Record<string, unknown>,
                  ),
                }
              : null,
            retry: null,
          });
          // Faz 12 B.8: run durumu kalıcı yazılır → uygulama yeniden başlatıldığında
          // bekleyen iş kaldığı yerden sürülür (eskiden "yeniden başlatılamadı").
          const runState = run.serialize();
          const bases = await captureApprovalBases(runRoot, result.pending);
          for (const call of result.pending) {
            try {
              const base = bases[String(call.id)];
              await queueApproval({
                id: call.id,
                sessionId,
                call,
                createdAt: Date.now(),
                runState,
                // B2: onayı isteyen ajan + run (restart sonrası etiket korunur).
                agentId: 'lead',
                runId,
                ...(base !== undefined ? { baseContent: base } : {}),
              });
            } catch (error) {
              // Kalıcı onay kuyruğu agent'ın durmasını gerektirmez.
              logError('agent.approval.persist.failed', {
                error: error instanceof Error ? error.message : String(error),
              });
            }
          }
          onPending?.(result.pending);
          emit({
            type: 'sys',
            content: t('agent.pendingLine', {
              count: result.pending.length,
              names: result.pending.map((c) => c.name).join(' · '),
            }),
          });
          return null;
        }
        clearActiveRun(sessionId, runId);
        logInfo('agent.run.done', {
          provider: providerName,
          model,
          mode,
          kind: result.kind,
          turns: result.steps,
          ms: Date.now() - runStartedAt,
        });
        // v1.0: turun başındaki placeholder ve tool sonrası açılan hedef mesaj
        // birlikte değerlendirilir (ikisi de boşsa gerçekten cevap yok demektir).
        if (cleanEmptyAssistant()) return t('agent.errEmptyReply');
        scheduleBackgroundCompaction(sessionId);
        return null;
      } catch (err) {
        // Boş mesaj temizliğinden ÖNCE bekleyen metni yaz.
        handler.flush();
        clearActiveRun(sessionId, runId);
        logError('agent.run.error', {
          provider: providerName,
          model,
          ...(err instanceof NetworkStreamError ? { phase: err.phase } : {}),
          error: err instanceof Error ? err.message : String(err),
        });
        if (ctrl.signal.aborted) return null;
        cleanEmptyAssistant();
        return formatProviderError(err);
      } finally {
        handler.flush();
        const activeRunId = activeRuns.get(sessionId)?.activityRunId;
        const stillPending = activeRunId === runId;
        if (!stillPending) {
          releaseRunHandler(sessionId, handler);
          // Aynı oturumda daha yeni bir run başladıysa akış bayrağını ve yeni
          // aktiviteyi bu eski turun temizliği bozmasın.
          if (!activeRunId) {
            store().setStreaming(sessionId, false);
            // Tur bitti: canlı sayaç son değeri yayımlanıp kısa süre sonra düşer.
            endLiveUsage(sessionId);
          }
          useAgentActivityStore.getState().end(sessionId, runId);
          if (abortRef.current.get(sessionId)?.controller === ctrl) {
            abortRef.current.delete(sessionId);
          }
        }
        try {
          onRetry?.(null);
        } catch {
          // UI temizliği turu bozmaz.
        }
      }
    },
    [t],
  );

  const resolvePending = useCallback(
    async (
      sessionId: string,
      decisions: Array<{ id: string; approved: boolean }>,
      onToolLine?: (line: AgentToolLine) => void,
      onPending?: (pending: ToolCall[], agentId?: string) => void,
      /** Onay sonrası devam eden turda retry göstergesini temizler. */
      onRetry?: (info: RetryInfo | null) => void,
    ): Promise<string | null> => {
      // Çok-köklü çalışma: onay OTURUMUN kökünde uygulanır; açık klasörün
      // değişmiş olması onayı engellemez (run kendi köküyle sürer). Kapı
      // kaldırıldı — kök `runRootForSession` ile oturumdan türetilir.
      const pendingSession = useSessionStore.getState().sessions.find((s) => s.id === sessionId);
      const active = activeRuns.get(sessionId);
      const settings = useSettingsStore.getState();
      // B1 — run-scoped worker kararları: worker'a ait id'ler (canlı bekleyen ya
      // da bu süreçte worker onayı olarak kaydedilmiş) lead run'ına değil
      // `workerApprovalGate`e yönlendirilir. Lead akışına yalnız kalan kararlar
      // girer; hepsi worker'sa burada biter. Bu blok `active` kontrolünden
      // ÖNCE gelir: lead `delegate` içinde beklerken `activeRuns` lead'i
      // gösterir, worker kararı asla lead'in `resolve`'una gitmemelidir.
      const { worker: workerDecisions, rest: leadDecisions } = splitWorkerDecisions(
        decisions,
        workerApprovalGate,
      );
      for (const d of workerDecisions) {
        let queued: Awaited<ReturnType<typeof takeApproval>>;
        try {
          queued = await takeApproval(d.id);
        } catch (error) {
          logError('agent.approval.take.failed', {
            error: error instanceof Error ? error.message : String(error),
          });
          // Kuyruk okunamasa bile karar canlı bekleyiciye ulaşsın (takılmasın).
          workerApprovalGate.settle(d.id, d.approved);
          continue;
        }
        const line = d.approved
          ? t('agent.approved', { id: d.id.slice(0, 8) })
          : t('agent.rejected', { id: d.id.slice(0, 8) });
        onToolLine?.({ type: 'sys', content: line });
        if (settings.auditEnabled) {
          void appendAudit({
            sessionId,
            tool: String(queued?.call.name ?? '?'),
            argsPreview: JSON.stringify(redact(queued?.call.args ?? {})).slice(0, 200),
            decision: d.approved ? 'approved' : 'rejected',
            result: line.slice(0, 200),
          });
        }
        // Canlı worker yoksa (iptal edilmiş/çözülmüş eski kart) sessizce yutulur:
        // lead run'ına asla `resolve` olarak gitmez.
        workerApprovalGate.settle(d.id, d.approved);
      }
      if (leadDecisions.length === 0) return null;
      decisions = leadDecisions;
      if (!active) {
        // Bellekte run yok; varsa görünen aktivite başka bir run'a ait olabilir.
        // Bu yolda aktiviteyi koşulsuz temizlemez.
        // Bellekte run yok (restart) — patch apply yine çalışır, agent devam etmez.
        // Yalnızca ONAYLANAN karar devam gerektirir; tamamı reddedildiyse işlem
        // başarıyla tamamlanmıştır (eskiden ret de "yeniden başlatılamıyor"
        // hatası üretiyordu).
        let needsRun = false;
        for (const d of decisions) {
          let queued: Awaited<ReturnType<typeof takeApproval>>;
          try {
            queued = await takeApproval(d.id);
          } catch (error) {
            logError('agent.approval.take.failed', {
              error: error instanceof Error ? error.message : String(error),
            });
            continue;
          }
          if (!queued) continue;
          let line: string | null = null;
          // Kademe kapısı: run bellekte yokken onaylanan komut çağrısı da
          // kademe tarafından engellenebilir (kullanıcı kart doğduktan sonra
          // kademeyi daraltmış olabilir). Bu durumda "yeniden başlatılamıyor"
          // demek yanıltıcı olurdu → kademe gerekçesi döner ve exec çalışmaz.
          const policyBlock =
            d.approved && isCommandTool(queued.call.name)
              ? decideTool(
                  queued.call.name,
                  (queued.call.args ?? {}) as Record<string, unknown>,
                  deriveApprovalMode(
                    useWorkspaceStore.getState().approvalModeByScope ?? {},
                    runRootForSession(pendingSession, useWorkspaceStore.getState().root),
                  ),
                  parseCustomAllowList(settings.customAllowList),
                  liveCommandPolicy(),
                )
              : null;
          if (policyBlock && !policyBlock.allowed) {
            line = t('agent.policyDenied', {
              reason: policyBlock.reason ?? t('tool.forbiddenCommand'),
            });
            onToolLine?.({ type: 'sys', content: line });
          } else if (d.approved) {
            needsRun = true;
          } else {
            line = t('agent.rejected', { id: d.id.slice(0, 8) });
            onToolLine?.({ type: 'sys', content: line });
          }
          // L5: run bellekte yokken verilen karar da audit'e yazılır. Eskiden
          // yalnız canlı run yolu audit üretiyordu → restart sonrası onay/ret
          // kararları denetim kaydında görünmüyordu.
          if (settings.auditEnabled) {
            void appendAudit({
              sessionId,
              tool: String(queued.call.name),
              argsPreview: JSON.stringify(redact(queued.call.args ?? {})).slice(0, 200),
              decision: d.approved ? 'approved' : 'rejected',
              result: (line ?? t('agent.cannotRestart')).slice(0, 200),
            });
          }
        }
        onRetry?.(null);
        return needsRun ? t('agent.cannotRestart') : null;
      }
      const { run, activityRunId } = active;
      const activityState = useAgentActivityStore.getState();
      const existingActivity = activityState.activities[sessionId];
      // Aktivite abort sonrası kapatılmış olabilir; aynı run kimliğiyle yeniden
      // açılır. Böylece olay işleyicisi değişmeden spinner da yeniden başlamaz.
      if (!existingActivity || existingActivity.runId !== activityRunId) {
        activityState.begin(sessionId, activityRunId);
      }
      const updateActivity = (patch: AgentActivityPatch) => {
        useAgentActivityStore.getState().update(sessionId, activityRunId, patch);
      };
      updateActivity({ phase: 'preparing', tool: null, retry: null });

      const store = useSessionStore.getState;
      store().setStreaming(sessionId, true);
      const callNames = new Map<string, string>();
      // Karar öncesi kuyruğu düşür.
      for (const d of decisions) {
        let queued: Awaited<ReturnType<typeof takeApproval>>;
        try {
          queued = await takeApproval(d.id);
        } catch (error) {
          logError('agent.approval.take.failed', {
            error: error instanceof Error ? error.message : String(error),
          });
          continue;
        }
        if (!queued) continue;
        if (!d.approved) {
          onToolLine?.({ type: 'sys', content: t('agent.rejected', { id: d.id.slice(0, 8) }) });
        } else {
          const call = queued.call;
          updateActivity({
            phase: 'tool',
            tool: {
              id: String(call.id),
              name: String(call.name),
              target: toolTarget(String(call.name), call.args as Record<string, unknown>),
            },
          });
          onToolLine?.({ type: 'sys', content: t('agent.approved', { id: d.id.slice(0, 8) }) });
        }
      }
      try {
        // resolve içindeki olayları kalıcı katmana yansıtmak için run'ın onEvent'i zaten bağlı;
        // burada ek satırlar için geçici dinleyici yeterli (run içi emit App'e gider).
        const result = await run.resolve(decisions);
        // Faz 1: onay sonrası turun trailing deltaları (temizlikten önce).
        flushRunDeltas(sessionId);
        void callNames;
        if (result.kind === 'needs-approval') {
          // Onay beklenirken üretim yok: canlı hız ölçümü durdurulur.
          endLiveUsage(sessionId);
          const pendingCall = result.pending[0];
          updateActivity({
            phase: 'awaiting_approval',
            tool: pendingCall
              ? {
                  id: String(pendingCall.id),
                  name: String(pendingCall.name),
                  target: toolTarget(
                    String(pendingCall.name),
                    pendingCall.args as Record<string, unknown>,
                  ),
                }
              : null,
            retry: null,
          });
          // M1: kalan kartlar kuyrukta KALIR — yeniden yazarken mevcut
          // `createdAt` korunur (sıra değişmesin) ve güncel `runState` yazılır
          // (INSERT OR REPLACE eski satırı siler; runState kaybı restart'ı bozar).
          const runState = run.serialize();
          const existing = await listApprovals(sessionId);
          const prevById = new Map(existing.map((a) => [a.id, a]));
          const pendingRoot = runRootForSession(pendingSession, useWorkspaceStore.getState().root);
          const bases = await captureApprovalBases(pendingRoot, result.pending);
          for (const call of result.pending) {
            const prev = prevById.get(call.id);
            try {
              const base = bases[String(call.id)] ?? prev?.baseContent;
              await queueApproval({
                id: call.id,
                sessionId,
                call,
                createdAt: prev?.createdAt ?? Date.now(),
                runState,
                // B2: önceki etiketi koru (yoksa lead + bu run).
                agentId: prev?.agentId ?? 'lead',
                runId: prev?.runId ?? activityRunId,
                ...(base !== undefined ? { baseContent: base } : {}),
              });
            } catch (error) {
              // DB kilidi onay kartının çalışmasını engellememeli.
              logError('agent.approval.persist.failed', {
                error: error instanceof Error ? error.message : String(error),
              });
            }
          }
          onPending?.(result.pending);
          onToolLine?.({
            type: 'sys',
            content: t('agent.pendingLine', {
              count: result.pending.length,
              names: result.pending.map((c) => c.name).join(' · '),
            }),
          });
          return null;
        }
        clearActiveRun(sessionId, activityRunId);
        // Onay turu metinsiz bitirse placeholder boş assistant satırı kalmasın.
        flushRunDeltas(sessionId);
        cleanBlankAssistantMessages(sessionId);
        store().setStreaming(sessionId, false);
        useAgentActivityStore.getState().end(sessionId, activityRunId);
        return null;
      } catch (err) {
        clearActiveRun(sessionId, activityRunId);
        flushRunDeltas(sessionId);
        cleanBlankAssistantMessages(sessionId);
        store().setStreaming(sessionId, false);
        useAgentActivityStore.getState().end(sessionId, activityRunId);
        return formatProviderError(err);
      } finally {
        try {
          onRetry?.(null);
        } catch {
          // UI temizliği turu bozmaz.
        }
      }
    },
    [t],
  );

  /**
   * Faz 12 B.8 — bekleyen onaylı işleri geri yükler.
   *
   * Uygulama yeniden başlatıldığında `pending_approvals.run_state` içindeki agent
   * durumu okunur ve tur kaldığı yerden sürülür (eskiden "yeniden başlatılamadı").
   * Dönen sayı: geri yüklenen oturum sayısı.
   */
  const restorePendingRuns = useCallback(
    async (
      onRetryFor?: (sessionId: string, info: RetryInfo | null) => void,
      onNoticeFor?: (sessionId: string, text: string) => void,
      onPendingFor?: (sessionId: string, pending: ToolCall[], agentId?: string) => void,
    ): Promise<number> => {
      const settings = useSettingsStore.getState();
      const ws = useWorkspaceStore.getState();
      const store = useSessionStore.getState;
      let restored = 0;
      let skipped = 0;
      // B1: worker onay kartları lead run'ından bağımsızdır; süreçle birlikte
      // ölen worker'ın kartı geri yüklenemez. Lead'in `delegate` çağrısı
      // yeniden sürülürken worker kartını kendisi üretir — bayat kartı
      // kuyrukta bırakmak kararı lead'in `resolve`'una yanlış yönlendirirdi.
      const workerApprovals = new Set<string>();
      const resumedJournalSessions = new Set<string>();
      let approvals: Awaited<ReturnType<typeof listApprovals>> = [];
      try {
        approvals = await listApprovals();
      } catch {
        return 0;
      }
      for (const a of approvals) {
        if (activeRuns.has(a.sessionId)) continue;
        if (isWorkerRunApproval(a)) {
          try {
            await takeApproval(a.id);
          } catch {
            // Best-effort: kart kuyrukta kalırsa aşağıdaki stale-id yolu yutar.
          }
          workerApprovals.add(a.sessionId);
          skipped += 1;
          continue;
        }
        if (!a.runState) continue;
        let state: AgentRunState;
        try {
          state = JSON.parse(a.runState) as AgentRunState;
        } catch {
          continue;
        }
        if (!state || !Array.isArray(state.msgs) || state.msgs.length === 0) continue;
        const sess = store().sessions.find((s) => s.id === a.sessionId);
        if (!sess) continue;
        // Run kökü canlı `ws.root` değil, oturumun kendi kapsamıdır (çok-köklü
        // çalışma: bekleyen iş, doğduğu projede sürer). Klasörsüz (eski)
        // oturumlar mevcut açık kökle çalışmaya devam eder.
        const runRoot = runRootForSession(sess, ws.root);
        if (!runRoot) {
          skipped += 1;
          continue;
        }
        // Komut kademesi bekleyen komut çağrısını engelliyorsa onay geri
        // yüklenmez: run sürülmez, kart kuyrukta kalır; kullanıcı kademeyi
        // gevşettiğinde boot yeniden dener → iş kaybolmaz. İnce karar
        // `decideTool`'da: `off` her iki komut aracını da kapatır, `readonly`
        // yalnız güvenli incelemeyi geçirir (yan etkili bir `exec_readonly`
        // komutu da o kademede çalışmamalı).
        if (commandPolicyBlocksTool(liveCommandPolicy(), a.call.name)) {
          skipped += 1;
          continue;
        }
        if (isCommandTool(a.call.name)) {
          const gate = decideTool(
            a.call.name,
            (a.call.args ?? {}) as Record<string, unknown>,
            deriveApprovalMode(ws.approvalModeByScope ?? {}, runRoot),
            parseCustomAllowList(settings.customAllowList),
            liveCommandPolicy(),
          );
          if (!gate.allowed) {
            skipped += 1;
            continue;
          }
        }
        const providerName: Provider = sess.provider ?? settings.currentProvider;
        const model = sess.model || settings.currentModel;
        const apiKey = apiKeyFor(providerName, settings.apiKeys);
        if (providerNeedsKey(providerName) && !apiKey.trim()) continue;

        // MCP araçları (yeniden bağlan).
        let extraTools: ToolDefinition[] = [];
        try {
          configureMcp({
            servers: settings.mcpServers,
            secrets: settings.mcpSecrets,
            root: runRoot,
            timeoutMs: settings.mcpTimeoutMs,
          });
          extraTools = await mcpToolsForAgent(runRoot);
          if (extraTools.length > 0) {
            // Faz A: şema maliyeti restore yolunda da ölçülür (uyarı tek kez).
            // Faz 7 (P0-A): ölçüm havuzdan okunur (ikinci tur yok).
            try {
              const notice = mcpBudgetNotice(
                mcpBudgetSnapshot(runRoot),
                windowFor(model, settings.customModels),
              );
              if (notice && shouldNotifyMcpBudget(a.sessionId, notice)) {
                onNoticeFor?.(a.sessionId, notice);
              }
            } catch {
              // Ölçüm başarısızsa restore sürer.
            }
          }
        } catch {
          extraTools = [];
        }

        // Çıktının yazılacağı assistant mesajı (yoksa yeni placeholder).
        const msgs = store().sessions.find((s) => s.id === a.sessionId)?.messages ?? [];
        let assistantId = '';
        for (let i = msgs.length - 1; i >= 0; i--) {
          if (msgs[i].role === 'assistant') {
            assistantId = msgs[i].id;
            break;
          }
        }
        if (!assistantId) {
          assistantId = createId();
          store().addMessage(a.sessionId, {
            id: assistantId,
            role: 'assistant',
            content: '',
            timestamp: Date.now(),
            model,
            provider: providerName,
          });
        }

        const callNames = new Map<string, string>();
        // Mod, run'ın doğduğu moddan gelir (state'te taşınır). Eski kayıtlarda
        // alan yok → oturumun o anki moduna düşülür. Böylece yeniden başlatma
        // sonrası mod değişse bile bekleyen iş yanlış modda çalışmaz.
        const restoreMode = resolveRestoreMode(
          normalizeAgentMode(state.agentMode, 'plan'),
          normalizeAgentMode(sess.agentMode, 'plan'),
        );
        const runId = createId();
        const updateActivity = (patch: AgentActivityPatch) => {
          useAgentActivityStore.getState().update(a.sessionId, runId, patch);
        };
        useAgentActivityStore.getState().begin(a.sessionId, runId);
        updateActivity({
          phase: 'awaiting_approval',
          tool: {
            id: String(a.call.id),
            name: String(a.call.name),
            target: toolTarget(String(a.call.name), a.call.args as Record<string, unknown>),
          },
        });
        const restoredHandler = makeRunEventHandler({
          sessionId: a.sessionId,
          assistantId,
          provider: providerName,
          model,
          callNames,
          emit: (line) => onNoticeFor?.(a.sessionId, line.content),
          activity: { runId, update: updateActivity },
          agentId: 'lead',
          runId,
        });
        registerRunHandler(a.sessionId, restoredHandler);
        const run = createAgentRun(
          state.msgs,
          {
            provider: providerName,
            apiKey,
            model,
            agentMode: restoreMode,
            // Bölüm 5: restore edilen run'da da görev listesi korunur.
            todoSeed: deriveTodoState(
              useSessionStore.getState().sessions.find((s) => s.id === a.sessionId)?.messages ?? [],
            ),
            systemPrompt:
              `${sess.systemPrompt || settings.systemPrompt || ''}\n${getModePrompt(restoreMode)}\n[workspace:${labelOfRoot(runRoot)}]`.trim() ||
              undefined,
            workspaceRoot: runRoot,
            approvalMode: deriveApprovalMode(ws.approvalModeByScope ?? {}, runRoot),
            params: settings.modelParams[model],
            thinkingLevel: resolveThinkingLevel(
              getModel(model, settings.customModels),
              sess.thinkingLevel,
              settings,
            ),
            thinkingBudgets: settings.thinkingBudgets,
            registry: resolveModels(settings.customModels),
            extraTools,
            extraAllow: parseCustomAllowList(settings.customAllowList),
            // Restore edilen run da canlı kademeyi okur: kullanıcı geçmiş bir
            // onayı kademeyi kapatmışken onaylayamaz.
            getCommandPolicy: liveCommandPolicy,
            execTimeoutMs: settings.execTimeoutMs,
            maxSteps: settings.agentMaxSteps,
            ...(settings.auditEnabled ? { auditSessionId: a.sessionId } : {}),
            ...(settings.cachePrompts !== false
              ? { cachePrompts: true, promptCacheKey: promptCacheKey(a.sessionId, model) }
              : {}),
            onRetry: (info: RetryInfo | null) => {
              if (info) {
                updateActivity({
                  phase: 'retrying',
                  tool: null,
                  retry: {
                    attempt: info.nextAttempt,
                    maxAttempts: info.maxAttempts,
                    delayMs: info.delayMs,
                  },
                });
              } else {
                updateActivity({ phase: 'thinking', retry: null });
              }
              onRetryFor?.(a.sessionId, info);
            },
            onAttemptStart: () => restoredHandler.snapshot(),
            onAttemptRollback: (snap) => restoredHandler.rollback(snap as RunAttemptSnapshot),
            onEvent: restoredHandler,
          },
          state,
        );
        activeRuns.set(a.sessionId, { run, activityRunId: runId });
        // Restore edilen run da "aktif akış" sayılır: eskiden yalnız aktivite
        // `awaiting_approval` yapılıyordu, `streaming` false kalıyordu →
        // mod seçici açık/tıklanabilir oluyor, Durdur butonu görünmüyor ve
        // kullanıcı onay beklerken farklı bir moda geçebiliyordu.
        store().setStreaming(a.sessionId, true);
        restored += 1;
        logInfo('agent.run.restored', { sessionId: a.sessionId, provider: providerName, model });
      }
      // ── D1: kalıcı delegasyon günlüğü ───────────────────────────────────
      // Uygulama worker koşarken/onay beklerken kapandıysa `delegate` çağrısı
      // kaydedilmiş leadState + autoResume ile sürülür. Tamamlanan görevler
      // günlükten döner (tekrar koşturulmaz), onay bekleyen worker runState'i
      // ile kaldığı yerden devam eder. Ağır iş boot'u bloklamaz: kurtarma
      // arka planda yürür; onay gerekirse kartlar callback ile UI'a eklenir.
      let journalEntries: Awaited<ReturnType<typeof delegationJournalStore.list>> = [];
      try {
        journalEntries = await delegationJournalStore.list();
      } catch {
        journalEntries = [];
      }
      for (const entry of journalEntries) {
        const sid = entry.sessionId;
        if (activeRuns.has(sid)) continue;
        if (!entry.leadState) continue;
        let state: AgentRunState;
        try {
          state = JSON.parse(entry.leadState) as AgentRunState;
        } catch {
          continue;
        }
        if (!state || !Array.isArray(state.msgs) || state.msgs.length === 0) continue;
        const autoPending = state.pending?.find(
          (p) => p.autoResume && String(p.call?.id) === entry.callId,
        );
        if (!autoPending || autoPending.call.name !== 'delegate') continue;
        const sess = store().sessions.find((x) => x.id === sid);
        if (!sess) continue;
        const teamSpec = normalizeTeamSpec(sess.team);
        const teamProfiles = teamSpec?.profiles ?? [];
        if (teamProfiles.length === 0) continue;
        const runRoot = runRootForSession(sess, ws.root);
        if (!runRoot) continue;
        const providerName: Provider = sess.provider ?? settings.currentProvider;
        const model = sess.model || settings.currentModel;
        if (!supportsTools(providerName, model, settings.customModels)) continue;
        if (settings.disabledProviders.includes(providerName)) continue;
        const apiKey = apiKeyFor(providerName, settings.apiKeys);
        if (providerNeedsKey(providerName) && !apiKey.trim()) continue;
        const restoreMode = resolveRestoreMode(
          normalizeAgentMode(state.agentMode, 'plan'),
          normalizeAgentMode(sess.agentMode, 'plan'),
        );
        // MCP araçları + repo bağlamı (lead delegasyondan sonra da kullanır).
        let extraTools: ToolDefinition[] = [];
        let projectBlock = '';
        try {
          configureMcp({
            servers: settings.mcpServers,
            secrets: settings.mcpSecrets,
            root: runRoot,
            timeoutMs: settings.mcpTimeoutMs,
          });
          const [tools, repoCtx] = await Promise.all([
            mcpToolsForAgent(runRoot).catch(() => []),
            buildRepoContext(runRoot, { model, customModels: settings.customModels }).catch(() => ({
              text: '',
              error: undefined,
            })),
          ]);
          extraTools = tools;
          projectBlock = repoCtx.text;
        } catch {
          extraTools = [];
        }
        const runId = createId();
        const assistantId = createId();
        const runApprovalMode = deriveApprovalMode(ws.approvalModeByScope ?? {}, runRoot);
        store().addMessage(sid, {
          id: assistantId,
          role: 'assistant',
          content: '',
          timestamp: Date.now(),
          model,
          provider: providerName,
          agentId: 'lead',
          runId,
        });
        const updateActivity = (patch: AgentActivityPatch) => {
          useAgentActivityStore.getState().update(sid, runId, patch);
        };
        useAgentActivityStore.getState().begin(sid, runId);
        updateActivity({
          phase: 'thinking',
          tool: null,
          retry: null,
        });
        const callNames = new Map<string, string>();
        const handler = makeRunEventHandler({
          sessionId: sid,
          assistantId,
          provider: providerName,
          model,
          callNames,
          emit: (line) => onNoticeFor?.(sid, line.content),
          activity: { runId, update: updateActivity },
          agentId: 'lead',
          runId,
          workspaceRoot: runRoot,
        });
        registerRunHandler(sid, handler);
        const budgetLimits = normalizeTeamBudgetLimits({
          maxTokens: settings.teamBudgetTokens,
          maxCostUsd: settings.teamBudgetUsd,
        });
        const teamBudget =
          budgetLimits.maxTokens !== undefined || budgetLimits.maxCostUsd !== undefined
            ? createTeamBudgetTracker(budgetLimits)
            : undefined;
        const teamRunner = makeTeamRunner({
          sessionId: sid,
          runRoot,
          runApprovalMode,
          teamSpec,
          settings,
          baseWorkerPrompt: sess.systemPrompt || settings.systemPrompt || '',
          projectBlock,
          onToolLine: (line) => onNoticeFor?.(sid, line.content),
          onPending: (pending, agentId) => onPendingFor?.(sid, pending, agentId),
          teamAbortControllers,
          workerApprovalGate,
          ...(teamBudget ? { teamBudget } : {}),
          makeRunEventHandler,
          cleanBlankAssistantMessages,
        });
        const teamDeps = {
          profiles: teamProfiles,
          runWorker: teamRunner.runTeamWorker,
          isolation: teamSpec?.isolation,
          mergeWorker: teamSpec?.isolation === 'worktree' ? teamRunner.mergeTeamWorker : undefined,
          verifierRounds: { used: 0 },
          journal: delegationJournalStore,
          ...(teamBudget ? { budget: teamBudget } : {}),
        };
        const teamTaskCtx: TeamTaskContext = {
          load: () =>
            useSessionStore.getState().sessions.find((x) => x.id === sid)?.teamTasks ?? [],
          save: (tasks) => useSessionStore.getState().setTeamTasks(sid, tasks),
          agentIds: teamProfiles.map((p) => p.id),
        };
        const taskBlock = teamTasksPrompt(normalizeTeamTasks(sess.teamTasks));
        const ctrl = new AbortController();
        abortRef.current.set(sid, { controller: ctrl, sessionId: sid, activityRunId: runId });
        const run = createAgentRun(
          state.msgs,
          {
            provider: providerName,
            apiKey,
            model,
            agentMode: restoreMode,
            todoSeed: deriveTodoState(
              useSessionStore.getState().sessions.find((x) => x.id === sid)?.messages ?? [],
            ),
            systemPrompt:
              [
                sess.systemPrompt || settings.systemPrompt || '',
                getModePrompt(restoreMode),
                teamRosterPrompt(teamProfiles, teamSpec?.isolation ?? 'shared'),
                taskBlock,
                projectBlock,
                `[workspace:${labelOfRoot(runRoot)}]`,
              ]
                .filter(Boolean)
                .join('\n')
                .trim() || undefined,
            team: teamDeps,
            teamTasks: teamTaskCtx,
            ...(teamBudget ? { budget: teamBudget, price: settings.prices[model] } : {}),
            agentId: 'lead',
            runId,
            sessionId: sid,
            workspaceRoot: runRoot,
            approvalMode: runApprovalMode,
            signal: ctrl.signal,
            params: settings.modelParams[model],
            thinkingLevel: resolveThinkingLevel(
              getModel(model, settings.customModels),
              sess.thinkingLevel,
              settings,
            ),
            thinkingBudgets: settings.thinkingBudgets,
            registry: resolveModels(settings.customModels),
            ...(settings.cachePrompts !== false
              ? { cachePrompts: true, promptCacheKey: promptCacheKey(sid, model) }
              : {}),
            extraTools,
            extraAllow: parseCustomAllowList(settings.customAllowList),
            getCommandPolicy: liveCommandPolicy,
            execTimeoutMs: settings.execTimeoutMs,
            maxSteps: settings.agentMaxSteps,
            ...(settings.auditEnabled ? { auditSessionId: sid } : {}),
            onRetry: (info: RetryInfo | null) => {
              if (info) {
                updateActivity({
                  phase: 'retrying',
                  tool: null,
                  retry: {
                    attempt: info.nextAttempt,
                    maxAttempts: info.maxAttempts,
                    delayMs: info.delayMs,
                  },
                });
              } else {
                updateActivity({ phase: 'thinking', retry: null });
              }
              onRetryFor?.(sid, info);
            },
            onAttemptStart: () => handler.snapshot(),
            onAttemptRollback: (snap) => handler.rollback(snap as RunAttemptSnapshot),
            onEvent: handler,
          },
          state,
        );
        activeRuns.set(sid, { run, activityRunId: runId });
        store().setStreaming(sid, true);
        resumedJournalSessions.add(sid);
        delegationResumeSessions.add(sid);
        restored += 1;
        logInfo('agent.run.restore.delegation', { sessionId: sid, callId: entry.callId });
        void (async () => {
          try {
            const result = await run.step();
            handler.flush();
            if (result.kind === 'needs-approval') {
              // Onay beklenirken üretim yok: canlı hız ölçümü durdurulur.
              endLiveUsage(sid);
              const pendingCall = result.pending[0];
              updateActivity({
                phase: 'awaiting_approval',
                tool: pendingCall
                  ? {
                      id: String(pendingCall.id),
                      name: pendingCall.name,
                      target: toolTarget(
                        String(pendingCall.name),
                        pendingCall.args as Record<string, unknown>,
                      ),
                    }
                  : null,
                retry: null,
              });
              const runState = run.serialize();
              const existing = await listApprovals(sid).catch(() => []);
              const prevById = new Map(existing.map((x) => [x.id, x]));
              const restoreSession = useSessionStore.getState().sessions.find((s) => s.id === sid);
              const restoreRoot = runRootForSession(
                restoreSession,
                useWorkspaceStore.getState().root,
              );
              const bases = await captureApprovalBases(restoreRoot, result.pending);
              for (const call of result.pending) {
                const prev = prevById.get(call.id);
                try {
                  const base = bases[String(call.id)] ?? prev?.baseContent;
                  await queueApproval({
                    id: call.id,
                    sessionId: sid,
                    call,
                    createdAt: prev?.createdAt ?? Date.now(),
                    runState,
                    agentId: prev?.agentId ?? 'lead',
                    runId: prev?.runId ?? runId,
                    ...(base !== undefined ? { baseContent: base } : {}),
                  });
                } catch (error) {
                  logError('agent.approval.persist.failed', {
                    error: error instanceof Error ? error.message : String(error),
                  });
                }
              }
              onPendingFor?.(sid, result.pending);
              onNoticeFor?.(
                sid,
                t('agent.pendingLine', {
                  count: result.pending.length,
                  names: result.pending.map((c) => c.name).join(' · '),
                }),
              );
            } else {
              clearActiveRun(sid, runId);
              cleanBlankAssistantMessages(sid, [assistantId, handler.targetId()]);
              store().setStreaming(sid, false);
              useAgentActivityStore.getState().end(sid, runId);
              releaseRunHandler(sid, handler);
            }
          } catch (err) {
            clearActiveRun(sid, runId);
            handler.flush();
            cleanBlankAssistantMessages(sid, [assistantId, handler.targetId()]);
            store().setStreaming(sid, false);
            useAgentActivityStore.getState().end(sid, runId);
            releaseRunHandler(sid, handler);
            if (!ctrl.signal.aborted) {
              logError('agent.run.restore.delegation.error', {
                sessionId: sid,
                error: err instanceof Error ? err.message : String(err),
              });
              const message = formatProviderError(err) ?? t('team.workerError');
              onNoticeFor?.(sid, message);
            }
          } finally {
            if (abortRef.current.get(sid)?.controller === ctrl) abortRef.current.delete(sid);
            delegationResumeSessions.delete(sid);
          }
        })();
      }

      const workerNoticeSessions = [...workerApprovals].filter(
        (sid) => !resumedJournalSessions.has(sid),
      );
      if (workerNoticeSessions.length > 0) {
        for (const sid of workerNoticeSessions) {
          onNoticeFor?.(sid, t('team.workerApprovalRestart'));
        }
        logInfo('agent.run.restore.workerApprovals', { count: workerNoticeSessions.length });
      }
      if (skipped > workerApprovals.size) {
        // Tek satır bilgi: iş kaybolmadı, yalnız bu anda sürülemedi
        // (kapsamı olmayan oturum + boş açık kök / kademe kapısı).
        const activeId = useSessionStore.getState().activeSessionId;
        if (activeId) {
          onNoticeFor?.(
            activeId,
            t('agent.restoreSkipped', { count: skipped - workerApprovals.size }),
          );
        }
        logInfo('agent.run.restore.skipped', {
          count: skipped - workerApprovals.size,
          scope: ws.root,
        });
      }
      return restored;
    },
    [t],
  );

  return { sendAgent, resolvePending, restorePendingRuns, abort };
}
