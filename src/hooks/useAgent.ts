import { useCallback, useRef } from 'react';
import {
  buildAgentHistory,
  createAgentRun,
  type AgentRun,
  type AgentHistoryItem,
  type AgentRunState,
} from '../lib/engine/agent';
import { listApprovals, queueApproval, takeApproval } from '../lib/engine/approvals';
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
import { scopeOfSession, sessionScopeBlockReason } from '../lib/workspaceScope';
import { apiKeyFor, providerDisabledMessage, providerNeedsKey } from './useStream';
import { formatProviderError, NetworkStreamError, type RetryInfo } from '../lib/providers/common';
import { PROVIDER_IDS, resolveModels } from '../lib/providers';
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
import type { AgentMode, AgentProfile, Provider, ToolEvent } from '../types';
import { isBlankAssistantMessage } from '../lib/message';
import { getModePrompt, normalizeAgentMode, resolveRestoreMode } from '../lib/engine/agentModes';
import {
  buildWorkerSystemPrompt,
  normalizeTeamSpec,
  workerApprovalNotice,
  teamRosterPrompt,
  workerBlockedTools,
  workerApprovalMode,
  workerEffectiveMode,
  workerWriteAllowed,
  TEAM_WORKER_TIMEOUT_MS,
  type TeamWorkerRequest,
  type TeamWorkerResult,
  type TeamMergeOutcome,
} from '../lib/engine/team';
import {
  joinRootRel,
  teamBranchName,
  teamWorktreePathForBranch,
  teamWorktreeRelPath,
} from '../lib/engine/teamWorktree';
import { gitApi } from '../lib/git/api';
import { cancelWriteLocksForSession, resetWriteLocks } from '../lib/engine/writeLock';
import { isPathInWriteScope } from '../lib/engine/writeScope';
import {
  buildSubagentContext,
  capSubagentResult,
  subagentContextBudget,
} from '../lib/engine/subagentContext';
import { previewArgs, toolTarget } from '../lib/engine/toolPreview';
import { normalizeOutput, stripAnsi } from '../lib/toolOutputDisplay';
import type { AgentEvent, ToolCall, ToolDefinition } from '../lib/engine/types';
import { createDeltaBatcher } from '../lib/deltaBatch';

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
 * Faz 1 — takım worker'larının iptal denetleyicileri (runId → controller).
 *
 * Worker'lar üst run'ın içinde ama kendi `assistantId`/`runId`'leriyle yaşar;
 * kullanıcı tek bir worker'ı Takım pane'inden durdurabilsin diye ayrı tutulur.
 */
const teamAbortControllers = new Map<string, AbortController>();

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
}): RunEventHandler {
  const { sessionId, assistantId, provider, model, callNames, emit, activity } = opts;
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
        updateActivity?.({ phase: 'thinking', tool: null, retry: null });
      } else if (e.k === 'text' && e.delta) {
        updateActivity?.({ phase: 'writing' });
        batcher.pushText(e.delta);
      } else if (e.k === 'reasoning' && e.delta) {
        updateActivity?.({ phase: 'thinking' });
        batcher.pushReasoning(e.delta);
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
      } else if (e.k === 'usage') {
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
          const settings = useSettingsStore.getState();
          const price = settings.prices[model];
          const ws = useWorkspaceStore.getState();
          const project =
            ws.label || (ws.root ? ws.root.split(/[\\/]/).filter(Boolean).pop() : undefined);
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
            latencyMs: 0,
            ttftMs: 0,
            status: 'ok',
            costUsd: price ? costForTokens(e.usage, price) : 0,
            estimated: price ? 0 : 1,
            toolMs: 0,
          });
        } catch {
          // stats kaydı akışı durdurmaz
        }
      } else if (e.k === 'done') {
        updateActivity?.({ phase: 'finalizing', tool: null });
        if (e.usage) {
          try {
            store().setMessageUsage(sessionId, targetId, e.usage);
          } catch {
            // yoksay
          }
        }
      } else if (e.k === 'tool_call') {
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
function cleanBlankAssistantMessages(sessionId: string, onlyIds?: string[]): boolean {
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
    }
  }, []);

  const sendAgent = useCallback(
    async (
      text: string,
      onToolLine?: (line: AgentToolLine) => void,
      images?: string[],
      onPending?: (pending: ToolCall[]) => void,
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

      if (!ws.root) {
        return t('agent.noWorkspace');
      }
      // Kapsam kapısı: başka klasöre ait bir sohbet açık klasörde çalıştırılmaz
      // (araçlar yanlış kökte çalışırdı). Klasörsüz eski sohbetler serbest.
      if (sessionScopeBlockReason(session, ws.root)) {
        return t('agent.scopeMismatch', { path: scopeOfSession(session) });
      }
      if (settings.activeEndpointId) {
        return t('agent.errCustomEndpoint');
      }

      const providerName: Provider = session.provider ?? settings.currentProvider;
      const model = session.model || settings.currentModel;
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
      const apiKey = apiKeyFor(providerName, settings.apiKeys);
      if (providerNeedsKey(providerName) && !apiKey.trim()) {
        return t('agent.errNoApiKey');
      }

      const userId = createId();
      const assistantId = createId();
      const now = Date.now();
      const runId = createId();
      const activityStore = useAgentActivityStore.getState();
      activityStore.begin(sessionId, runId);
      store().setStreaming(sessionId, true);
      store().addMessage(sessionId, {
        id: userId,
        role: 'user',
        content: trimmed,
        timestamp: now,
        model,
        provider: providerName,
        ...(images && images.length > 0 ? { images: [...images] } : {}),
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
          root: ws.root,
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
            const tools = await mcpToolsForAgent();
            if (settings.mcpServers.some((s) => s.enabled) && tools.length === 0) {
              emit({ type: 'warn', content: t('agent.mcpUnreachable') });
            } else if (tools.length > 0) {
              // Faz A: tool şemaları bağlamın görünmez parçası — kaç token
              // yediğini ölçüp eşik aşılırsa kullanıcıya söyle (kesme yok).
              try {
                const budget = mcpBudgetSnapshot();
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
            const repoCtx = await buildRepoContext(ws.root, {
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
        const workerMaxSteps = settings.agentMaxSteps > 0 ? Math.min(settings.agentMaxSteps, 6) : 6;

        const runTeamWorker = async (req: TeamWorkerRequest): Promise<TeamWorkerResult> => {
          const profile: AgentProfile = req.profile;
          const workerRunId = createId();
          const assistantId = createId();
          const teamStore = useTeamActivityStore.getState;
          const ctrl = new AbortController();
          const abortFromParent = () => ctrl.abort();
          if (req.signal) {
            if (req.signal.aborted) ctrl.abort();
            else req.signal.addEventListener('abort', abortFromParent, { once: true });
          }
          teamAbortControllers.set(workerRunId, ctrl);
          // Duvar saati zaman aşımı: takılan sağlayıcı tüm delegasyonu
          // bekletmesin. İptal, kullanıcı iptalinden ayrı raporlanır.
          let timedOut = false;
          const timeoutTimer = setTimeout(() => {
            timedOut = true;
            ctrl.abort();
          }, TEAM_WORKER_TIMEOUT_MS);
          teamStore().begin({
            runId: workerRunId,
            sessionId,
            agentId: profile.id,
            agentName: profile.name,
            provider: profile.provider,
            model: profile.model,
            assistantId,
          });
          const workerKey = apiKeyFor(profile.provider, settings.apiKeys);
          const fail = (message: string): TeamWorkerResult => {
            clearTimeout(timeoutTimer);
            teamStore().end(workerRunId, 'error', message);
            teamAbortControllers.delete(workerRunId);
            if (req.signal) req.signal.removeEventListener('abort', abortFromParent);
            return { text: '', steps: 0, error: message };
          };
          if (settings.disabledProviders.includes(profile.provider)) {
            return fail(
              providerDisabledMessage(profile.provider, settings.disabledProviders) ??
                t('agent.errNoApiKey'),
            );
          }
          if (providerNeedsKey(profile.provider) && !workerKey.trim()) {
            return fail(t('agent.errNoApiKey'));
          }
          if (!supportsTools(profile.provider, profile.model, settings.customModels)) {
            return fail(
              t('agent.errNoTools', {
                provider: profile.provider,
                model: profile.model,
                providers: PROVIDER_IDS.join('|'),
              }),
            );
          }
          // Faz 2: yazma yetkisi onay moduna göre belirlenir. `auto-read`
          // salt-okunur keşif modudur → worker sessizce salt-okunura düşer
          // (hata değil). `manual` modda koordinatörün `delegate` çağrısı onay
          // kartına düşer ve kullanıcının onayı worker'ın yazma izni sayılır;
          // `auto-edit` ise onaysız yazar. bkz. `team.workerWriteAllowed`.
          const writable = workerWriteAllowed(profile, ws.approvalMode);
          const workerMode = workerEffectiveMode(profile, ws.approvalMode);
          // A3 — worktree izolasyonu: yazan worker kendi kopyasında koşar.
          // Açılış hatası koşuyu düşürür (sessizce paylaşılan köke düşülmez —
          // kullanıcı izolasyon beklerken yazmalar ana köke karışırdı).
          const isolated = teamSpec?.isolation === 'worktree' && writable;
          let workerRoot = ws.root;
          let wtBranch: string | undefined;
          let wtPath: string | undefined;
          let wtCommitted = false;
          let wtKeep = false;
          if (isolated) {
            wtBranch = teamBranchName(workerRunId, profile.id);
            wtPath = joinRootRel(ws.root, teamWorktreeRelPath(workerRunId, profile.id));
            try {
              await gitApi.teamWorktreeAdd(ws.root, wtPath, wtBranch);
            } catch (e) {
              const detail =
                (e as { message?: unknown } | null)?.message != null
                  ? String((e as { message?: unknown }).message)
                  : e instanceof Error
                    ? e.message
                    : String(e);
              return fail(`${t('team.worktreeCreateFailed')}: ${detail}`);
            }
            workerRoot = wtPath;
            teamStore().update(workerRunId, { branch: wtBranch, worktreePath: wtPath });
          }
          // Worker'ın kendi assistant mesajı (metin buraya akar).
          store().addMessage(sessionId, {
            id: assistantId,
            role: 'assistant',
            content: '',
            timestamp: Date.now(),
            model: profile.model,
            provider: profile.provider,
            agentId: profile.id,
            agentName: profile.name,
            runId: workerRunId,
          });
          const workerCallNames = new Map<string, string>();
          const workerEmit = (line: AgentToolLine) => {
            // Worker araç satırları ana zaman çizelgesine ajan etiketiyle düşer.
            onToolLine?.({ ...line, content: `[${profile.name}] ${line.content}` });
          };
          const workerHandler = makeRunEventHandler({
            sessionId,
            assistantId,
            provider: profile.provider,
            model: profile.model,
            callNames: workerCallNames,
            emit: workerEmit,
            agentId: profile.id,
            agentName: profile.name,
            runId: workerRunId,
          });
          const updateWorker = (patch: {
            phase?: 'preparing' | 'thinking' | 'writing' | 'tool' | 'finalizing';
            tool?: { id: string; name: string; target?: string } | null;
            steps?: number;
            assistantId?: string;
          }) => teamStore().update(workerRunId, patch);
          try {
            // Worker kendi bütçesine göre kırpılmış geçmişle başlar.
            const budget = subagentContextBudget(profile.model, settings.customModels);
            const ctx = buildSubagentContext(req.history, budget);
            const workerSystemPrompt = [
              buildWorkerSystemPrompt(profile, baseWorkerPrompt, req.files, writable, wtBranch),
              projectBlock,
              `[workspace:${isolated && wtPath ? wtPath : ws.label || ws.root}]`,
            ]
              .filter(Boolean)
              .join('\n')
              .trim();
            const workerRun = createAgentRun(
              [...ctx.history, { role: 'user', content: req.task }],
              {
                provider: profile.provider,
                apiKey: workerKey,
                model: profile.model,
                agentName: profile.name,
                runId: workerRunId,
                agentMode: workerMode,
                toolsMode: workerMode,
                // Faz 1: okuma worker'ı yazamaz/çalıştıramaz, alt-agent açamaz.
                // Faz 2: yazabilen worker yazma araçlarını alır; özyineleme
                // (`subagent`/`delegate`), planlama ve MCP yine kapalı.
                disallowTools: workerBlockedTools(writable, liveCommandPolicy()),
                // Faz 2: kilit beklerken kuyruk adilli olsun (lead karışmasın).
                agentId: profile.id,
                sessionId,
                // A2: etkin yazma kapsamı. Görev `files` bildirdiyse araç kapısı
                // bu listeyle sınırlanır (onay kartındaki kapsam gerçek sınırdır);
                // yoksa profilin kendi `writePaths` sınırı geçerlidir.
                ...(req.writePaths?.length
                  ? { writePaths: req.writePaths }
                  : profile.writePaths?.length
                    ? { writePaths: profile.writePaths }
                    : {}),
                maxSteps: workerMaxSteps,
                systemPrompt: workerSystemPrompt || undefined,
                workspaceRoot: workerRoot,
                approvalMode: workerApprovalMode(profile, ws.approvalMode),
                signal: ctrl.signal,
                params: settings.modelParams[profile.model],
                registry: resolveModels(settings.customModels),
                extraAllow: parseCustomAllowList(settings.customAllowList),
                // Komut kademesi canlı okunur: kullanıcı koşan worker'da da
                // kademeyi daraltınca bir sonraki komut çağrısı engellenir.
                getCommandPolicy: liveCommandPolicy,
                execTimeoutMs: settings.execTimeoutMs,
                ...(settings.auditEnabled ? { auditSessionId: sessionId } : {}),
                onEvent: (e) => {
                  workerHandler(e);
                  // Handler araç sonuçları arasına girince yeni hedef açabilir;
                  // Terminal'in akış göstergesi doğru mesajı işaret etsin.
                  if (workerHandler.targetId() !== assistantId) {
                    updateWorker({ assistantId: workerHandler.targetId() });
                  }
                  if (e.k === 'turn_start') updateWorker({ phase: 'thinking' });
                  else if (e.k === 'text') updateWorker({ phase: 'writing' });
                  else if (e.k === 'tool_call') {
                    updateWorker({
                      phase: 'tool',
                      tool: {
                        id: String(e.call.id),
                        name: String(e.call.name),
                        target: toolTarget(
                          String(e.call.name),
                          e.call.args as Record<string, unknown>,
                        ),
                      },
                    });
                  } else if (e.k === 'tool_result') {
                    updateWorker({ phase: 'finalizing', tool: null });
                  } else if (e.k === 'done') {
                    updateWorker({ phase: 'finalizing' });
                  }
                },
                onAttemptStart: () => workerHandler.snapshot(),
                onAttemptRollback: (snap) => workerHandler.rollback(snap as RunAttemptSnapshot),
              },
            );
            const result = await workerRun.step();
            // Zaman aşımı yalnız worker koşusunu kapsar; sonraki worktree
            // commit/merge adımları kendi hata yollarına sahiptir.
            clearTimeout(timeoutTimer);
            workerHandler.flush();
            if (result.kind === 'needs-approval') {
              // B1 (daraltma): worker onay isteyemez. `exec` worker araç
              // setinden çıkarıldığı için bu yol artık yalnız `create_snapshot`
              // gibi artık araçlarda tetiklenir. Mesaj eyleme dönük: hangi
              // ajan, hangi araç ve koordinatörün ne yapması gerektiği yazılır.
              const names = result.pending.map((c) => String(c.name));
              const message = workerApprovalNotice(profile.name, names);
              teamStore().end(workerRunId, 'error', message);
              return { text: '', steps: 0, error: message };
            }
            // A3 — başarılı koşuda değişiklikler dalda commit'lenir; merge
            // koordinatörün `merge_worker` adımına kalır (kullanıcı onaylı).
            let worktreeInfo: TeamWorkerResult['worktree'];
            if (isolated && wtBranch && wtPath) {
              try {
                const st = await gitApi.status(wtPath);
                const paths = st.files.map((f) => f.path);
                if (paths.length === 0) {
                  worktreeInfo = { branch: wtBranch, path: wtPath, committed: false };
                } else {
                  const commitMsg = `macrocode: ${profile.id} ${req.task.slice(0, 80)}`;
                  const commit = await gitApi.teamCommit(wtPath, commitMsg, paths);
                  wtCommitted = true;
                  let preview: Awaited<ReturnType<typeof gitApi.teamMergePreview>> | undefined;
                  try {
                    preview = await gitApi.teamMergePreview(ws.root, wtBranch);
                  } catch {
                    preview = undefined;
                  }
                  // Kapsam denetimi: araç kapısına rağmen kapsam dışına çıkan
                  // dosya varsa (ör. eski/kayıp kapsam) rapor uyarısına eklenir.
                  const outOfScope = req.files
                    ? paths.filter((p) => !isPathInWriteScope(req.files!, p))
                    : [];
                  worktreeInfo = {
                    branch: wtBranch,
                    path: wtPath,
                    committed: true,
                    commitSha: commit.sha,
                    fileCount: preview?.fileCount,
                    insertions: preview?.insertions,
                    deletions: preview?.deletions,
                    ...(outOfScope.length > 0 ? { outOfScope } : {}),
                  };
                }
              } catch (e) {
                // Commit edilemedi: worktree korunur (yetim olarak panelde
                // görünür, kullanıcı atabilir) — iş sessizce kaybolmaz.
                wtKeep = true;
                const detail =
                  (e as { message?: unknown } | null)?.message != null
                    ? String((e as { message?: unknown }).message)
                    : e instanceof Error
                      ? e.message
                      : String(e);
                const message = `${t('team.worktreeCommitFailed')}: ${detail}`;
                teamStore().end(workerRunId, 'error', message);
                return {
                  text: '',
                  steps: result.steps,
                  error: `${message} (branch: ${wtBranch})`,
                  worktree: { branch: wtBranch, path: wtPath, committed: false },
                };
              }
            }
            cleanBlankAssistantMessages(sessionId, [assistantId, workerHandler.targetId()]);
            const capped = capSubagentResult(result.text);
            updateWorker({ steps: result.steps });
            teamStore().end(workerRunId, 'done');
            return {
              text: capped.text,
              steps: result.steps,
              ...(result.usage ? { usage: result.usage } : {}),
              ...(worktreeInfo ? { worktree: worktreeInfo } : {}),
            };
          } catch (err) {
            workerHandler.flush();
            cleanBlankAssistantMessages(sessionId, [assistantId, workerHandler.targetId()]);
            if (ctrl.signal.aborted) {
              if (timedOut) {
                const message = `worker timed out after ${Math.round(TEAM_WORKER_TIMEOUT_MS / 1000)}s`;
                teamStore().end(workerRunId, 'error', message);
                return { text: '', steps: 0, error: message };
              }
              teamStore().end(workerRunId, 'aborted');
              return { text: '', steps: 0, error: 'cancelled' };
            }
            logError('agent.team.worker.error', {
              agent: profile.id,
              provider: profile.provider,
              model: profile.model,
              error: err instanceof Error ? err.message : String(err),
            });
            const message = formatProviderError(err) ?? t('team.workerError');
            teamStore().end(workerRunId, 'error', message);
            return { text: '', steps: 0, error: message };
          } finally {
            clearTimeout(timeoutTimer);
            workerHandler.flush();
            // A3 — commit'lenmemiş worktree temizlenir (iptal/hata/değişiklik
            // yok). Commit hatasında (`wtKeep`) worktree yetim olarak kalır.
            if (wtBranch && wtPath && !wtCommitted && !wtKeep) {
              try {
                await gitApi.teamWorktreeRemove(ws.root, wtPath, wtBranch, true, true);
              } catch {
                // Best-effort: yetim worktree panelde bildirilir.
              }
            }
            teamAbortControllers.delete(workerRunId);
            if (req.signal) req.signal.removeEventListener('abort', abortFromParent);
          }
        };

        // A3 — merge köprüsü: yol dal adından türetilir (model yol veremez).
        const mergeTeamWorker = async (
          branch: string,
          signal?: AbortSignal,
        ): Promise<TeamMergeOutcome> => {
          if (signal?.aborted) return { status: 'error', message: 'cancelled' };
          const wtPath = teamWorktreePathForBranch(ws.root, branch);
          if (!wtPath) return { status: 'error', message: 'invalid team branch' };
          try {
            const r = await gitApi.teamMerge(ws.root, branch, wtPath);
            return {
              status: r.status,
              message: r.message,
              commitSha: r.commitSha,
              conflictedFiles: r.conflictedFiles,
              fileCount: r.fileCount,
              insertions: r.insertions,
              deletions: r.deletions,
            };
          } catch (e) {
            const detail =
              (e as { message?: unknown } | null)?.message != null
                ? String((e as { message?: unknown }).message)
                : e instanceof Error
                  ? e.message
                  : String(e);
            return { status: 'error', message: detail };
          }
        };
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
              }
            : undefined;
        const roster = teamRosterPrompt(teamProfiles, teamSpec?.isolation ?? 'shared');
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
              // Faz 9: proje haritası + anahtar dosyalar + kalıcı notlar.
              projectBlock,
              `[workspace:${ws.label || ws.root}]${todoBlock}`,
            ]
              .filter(Boolean)
              .join('\n')
              .trim() || undefined,
          // Faz 1: takım tanımlıysa `delegate` aracı sunulur.
          ...(teamDeps ? { team: teamDeps } : {}),
          agentId: 'lead',
          runId,
          // Faz 2: yazma kilidi sahibi/kuyruk etiketi + oturum bazlı iptal.
          sessionId,
          workspaceRoot: ws.root,
          approvalMode: ws.approvalMode,
          signal: ctrl.signal,
          params: settings.modelParams[model],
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
          for (const call of result.pending) {
            try {
              await queueApproval({
                id: call.id,
                sessionId,
                call,
                createdAt: Date.now(),
                runState,
                // B2: onayı isteyen ajan + run (restart sonrası etiket korunur).
                agentId: 'lead',
                runId,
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
          if (!activeRunId) store().setStreaming(sessionId, false);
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
      onPending?: (pending: ToolCall[]) => void,
      /** Onay sonrası devam eden turda retry göstergesini temizler. */
      onRetry?: (info: RetryInfo | null) => void,
    ): Promise<string | null> => {
      // Savunma: onay, oturumun kendi kapsamı açık klasörle uyuşmuyorsa
      // uygulanmaz (run canlı kökü kullanıyor olabilir). Onay kuyrukta kalır;
      // kullanıcı klasöre geri dönünce karar verebilir.
      const pendingSession = useSessionStore.getState().sessions.find((s) => s.id === sessionId);
      if (sessionScopeBlockReason(pendingSession, useWorkspaceStore.getState().root)) {
        return t('agent.scopeMismatch', { path: scopeOfSession(pendingSession) });
      }
      const active = activeRuns.get(sessionId);
      if (!active) {
        // Bellekte run yok; varsa görünen aktivite başka bir run'a ait olabilir.
        // Bu yolda aktiviteyi koşulsuz temizlemeyiz.
        const settings = useSettingsStore.getState();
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
                    scopeOfSession(pendingSession) || useWorkspaceStore.getState().root,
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
          for (const call of result.pending) {
            const prev = prevById.get(call.id);
            try {
              await queueApproval({
                id: call.id,
                sessionId,
                call,
                createdAt: prev?.createdAt ?? Date.now(),
                runState,
                // B2: önceki etiketi koru (yoksa lead + bu run).
                agentId: prev?.agentId ?? 'lead',
                runId: prev?.runId ?? activityRunId,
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
    ): Promise<number> => {
      const settings = useSettingsStore.getState();
      const ws = useWorkspaceStore.getState();
      if (!ws.root) return 0;
      const store = useSessionStore.getState;
      let restored = 0;
      let skipped = 0;
      let approvals: Awaited<ReturnType<typeof listApprovals>> = [];
      try {
        approvals = await listApprovals();
      } catch {
        return 0;
      }
      for (const a of approvals) {
        if (activeRuns.has(a.sessionId)) continue;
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
        // Kapsam uyuşmazlığı: başka klasörde doğmuş bekleyen iş bu klasörde
        // sürülmez (yanlış kökte yazma riski). İş kuyrukta kalır; kullanıcı
        // ilgili klasöre dönünce geri yüklenir.
        if (sessionScopeBlockReason(sess, ws.root)) {
          skipped += 1;
          continue;
        }
        // Run kökü canlı `ws.root` değil, oturumun kendi kapsamıdır. Klasörsüz
        // (eski) oturumlar mevcut açık kökle çalışmaya devam eder.
        const sessionScope = scopeOfSession(sess);
        const runRoot = sessionScope || ws.root;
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
          extraTools = await mcpToolsForAgent();
          if (extraTools.length > 0) {
            // Faz A: şema maliyeti restore yolunda da ölçülür (uyarı tek kez).
            // Faz 7 (P0-A): ölçüm havuzdan okunur (ikinci tur yok).
            try {
              const notice = mcpBudgetNotice(
                mcpBudgetSnapshot(),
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
      if (skipped > 0) {
        // Tek satır bilgi: iş kaybolmadı, yalnız bu klasörde sürülmedi.
        const activeId = useSessionStore.getState().activeSessionId;
        if (activeId) {
          onNoticeFor?.(activeId, t('agent.restoreSkipped', { count: skipped }));
        }
        logInfo('agent.run.restore.skipped', { count: skipped, scope: ws.root });
      }
      return restored;
    },
    [t],
  );

  return { sendAgent, resolvePending, restorePendingRuns, abort };
}
