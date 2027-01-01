import type { AgentProfile } from '../types';
import type { ApprovalMode, CommandPolicy, ToolCall } from '../lib/engine/types';
import { createAgentRun, type AgentRunState } from '../lib/engine/agent';
import { listApprovals, queueApproval, takeApproval } from '../lib/engine/approvals';
import { captureApprovalBases } from '../lib/engine/approvalBase';
import { logError } from '../lib/logger';
import { t } from '../lib/i18n/core';
import { createId, useSessionStore } from '../store/session';
import { useTeamActivityStore } from '../store/teamActivity';
import { useSettingsStore } from '../store/settings';
import { useWorkspaceStore } from '../store/workspace';
import { apiKeyFor, providerDisabledMessage, providerNeedsKey } from './useStream';
import { formatProviderError } from '../lib/providers/common';
import { PROVIDER_IDS, getModel, resolveModels } from '../lib/providers';
import { resolveThinkingLevel } from '../lib/providers/thinking';
import { supportsTools } from '../lib/engine/providers';
import { parseCustomAllowList } from '../lib/engine/policy';
import { normalizeCommandPolicy } from '../lib/engine/commandPolicy';
import {
  buildWorkerSystemPrompt,
  normalizeTeamSpec,
  workerApprovalNotice,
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
import {
  buildSubagentContext,
  capSubagentResult,
  subagentContextBudget,
} from '../lib/engine/subagentContext';
import { isPathInWriteScope } from '../lib/engine/writeScope';
import { toolTarget } from '../lib/engine/toolPreview';
import type { WorkerApprovalGate } from '../lib/engine/workerApprovals';
import type { TeamBudgetTracker } from '../lib/engine/teamBudget';
import type { AgentToolLine, RunAttemptSnapshot, RunEventHandler } from './useAgent';

export interface TeamRunnerContext {
  sessionId: string;
  runRoot: string;
  runApprovalMode: ApprovalMode;
  teamSpec: ReturnType<typeof normalizeTeamSpec>;
  settings: ReturnType<typeof useSettingsStore.getState>;
  baseWorkerPrompt: string;
  projectBlock: string;
  onToolLine?: (line: AgentToolLine) => void;
  onPending?: (pending: ToolCall[], agentId?: string) => void;
  teamAbortControllers: Map<string, AbortController>;
  workerApprovalGate: WorkerApprovalGate;
  /** P1: lead + tüm worker'ların paylaştığı takım bütçe sayacı. */
  teamBudget?: TeamBudgetTracker;
  makeRunEventHandler: (opts: {
    sessionId: string;
    assistantId: string;
    provider: AgentProfile['provider'];
    model: string;
    callNames: Map<string, string>;
    emit: (line: AgentToolLine) => void;
    agentId?: string;
    agentName?: string;
    runId?: string;
    /** Canlı tok/s sayacı beslesin mi (worker'lar `false` geçer). */
    live?: boolean;
  }) => RunEventHandler;
  cleanBlankAssistantMessages: (sessionId: string, onlyIds?: string[]) => boolean;
}

/**
 * Takım worker'larını koşturan kapanışın (eski `sendAgent` içi) bağımsız hali.
 *
 * Hem yeni turlar (`sendAgent`) hem de D1 günlük kurtarmasıyla açılan lead
 * run'ları aynı worker altyapısını kullanır: onay kuyruğu, worktree, iptal,
 * kalıcı günlük durumu.
 */
export function makeTeamRunner(ctx: TeamRunnerContext): {
  runTeamWorker: (req: TeamWorkerRequest) => Promise<TeamWorkerResult>;
  mergeTeamWorker: (branch: string, signal?: AbortSignal) => Promise<TeamMergeOutcome>;
} {
  const {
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
    teamBudget,
    makeRunEventHandler,
    cleanBlankAssistantMessages,
  } = ctx;
  const ws = useWorkspaceStore.getState();
  const store = useSessionStore.getState;
  // `liveCommandPolicy` — güncel komut kademesi (onay her adımda taze okunur).
  const liveCommandPolicy = (): CommandPolicy =>
    normalizeCommandPolicy(useSettingsStore.getState().commandPolicy);

  const runTeamWorker = async (req: TeamWorkerRequest): Promise<TeamWorkerResult> => {
    const profile: AgentProfile = req.profile;
    // D1 — günlükten sürülen worker kendi run kimliğini korur (worktree
    // dalı ve onay kuyruğu etiketi aynı kalır).
    const workerRunId = req.resume?.runId ?? createId();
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
    // bekletmesin. İptal, kullanıcı iptalinden ayrı raporlanır. Kullanıcı
    // onayı beklenen süre bütçeye sayılmaz: kart açıkken sayaç durur,
    // karar gelince yeniden kurulur.
    let timedOut = false;
    let timeoutTimer: ReturnType<typeof setTimeout> | undefined;
    const armTimeout = () => {
      if (timeoutTimer) clearTimeout(timeoutTimer);
      timeoutTimer = setTimeout(() => {
        timedOut = true;
        ctrl.abort();
      }, TEAM_WORKER_TIMEOUT_MS);
    };
    const clearWorkerTimeout = () => {
      if (timeoutTimer) clearTimeout(timeoutTimer);
      timeoutTimer = undefined;
    };
    armTimeout();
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
      clearWorkerTimeout();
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
    const writable = workerWriteAllowed(profile, runApprovalMode);
    const workerMode = workerEffectiveMode(profile, runApprovalMode);
    // A3 — worktree izolasyonu: yazan worker kendi kopyasında koşar.
    // Açılış hatası koşuyu düşürür (sessizce paylaşılan köke düşülmez —
    // kullanıcı izolasyon beklerken yazmalar ana köke karışırdı).
    const isolated =
      (teamSpec?.isolation === 'worktree' && writable) ||
      Boolean(req.resume?.worktreePath && req.resume?.branch);
    let workerRoot = runRoot;
    let wtBranch: string | undefined;
    let wtPath: string | undefined;
    let wtCommitted = false;
    let wtKeep = false;
    if (isolated && req.resume?.worktreePath && req.resume?.branch) {
      // D1: izole worker onay beklerken kesildiyse aynı worktree'den sürer
      // (yeniden oluşturmak diskteki kısmi değişiklikleri kaybederdi).
      wtBranch = req.resume.branch;
      wtPath = req.resume.worktreePath;
      workerRoot = wtPath;
      teamStore().update(workerRunId, { branch: wtBranch, worktreePath: wtPath });
    } else if (isolated) {
      wtBranch = teamBranchName(workerRunId, profile.id);
      wtPath = joinRootRel(runRoot, teamWorktreeRelPath(workerRunId, profile.id));
      try {
        await gitApi.teamWorktreeAdd(runRoot, wtPath, wtBranch);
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
      // Canlı tok/s sayacı oturum başına tektir: worker'lar lead'in ölçümünü
      // ezmesin (worker ilerlemesi `teamActivity` store'unda izlenir).
      live: false,
    });
    const updateWorker = (patch: {
      phase?: 'preparing' | 'thinking' | 'writing' | 'tool' | 'awaiting_approval' | 'finalizing';
      tool?: { id: string; name: string; target?: string } | null;
      steps?: number;
      assistantId?: string;
    }) => teamStore().update(workerRunId, patch);
    // B1: bu worker'ın kuyruğa yazdığı ama henüz karara bağlanmamış onay
    // id'leri. İptal/hata/zaman aşımında kuyruktan düşürülür (yetim kart
    // kalmasın; stale id'lere tıklama kapı tarafından yutulur).
    let outstandingApprovalIds: string[] = [];
    const discardOutstandingApprovals = async (): Promise<void> => {
      const ids = outstandingApprovalIds;
      outstandingApprovalIds = [];
      for (const id of ids) {
        try {
          await takeApproval(id);
        } catch {
          // Kuyruk temizliği best-effort; akışı engellemez.
        }
      }
    };
    // P1 — harici ACP ajanı worker olarak: kendi provider stream'i yok,
    // salt-okunur ACP oturumu açılır; dosya/komut istekleri ACP host jail +
    // `auto-read` izin politikasından geçer (yazma/terminal kapalı).
    if (profile.acpAgentId) {
      const acpId = profile.acpAgentId;
      const cfg = settings.acpAgents.find((a) => a.id === acpId && a.enabled);
      if (!cfg) return fail(t('team.acpMissing', { id: acpId }));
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
      let handle: {
        prompt(text: string): Promise<{ stopReason: string }>;
        cancel(): Promise<void>;
        dispose(): Promise<void>;
      } | null = null;
      const onAbort = () => {
        void handle?.cancel().catch(() => undefined);
      };
      ctrl.signal.addEventListener('abort', onAbort, { once: true });
      try {
        const [{ createAcpStdioTransport }, { openAcpSession }, { autoPermissionOutcome }] =
          await Promise.all([
            import('../lib/engine/acp/transports/stdio'),
            import('../lib/engine/acp/session'),
            import('../lib/engine/acp/protocol'),
          ]);
        const env = settings.acpSecrets[acpId] ?? {};
        const transport = createAcpStdioTransport({
          agentId: acpId,
          command: cfg.command,
          args: cfg.args,
          env,
          cwd: runRoot,
        });
        const promptText = [
          buildWorkerSystemPrompt(profile, baseWorkerPrompt, req.files, false),
          projectBlock,
          `[workspace:${ws.label || runRoot}]`,
          '',
          `TASK: ${req.task}`,
        ]
          .filter((part, i) => part || i === 3)
          .join('\n')
          .trim();
        let text = '';
        handle = await openAcpSession({
          command: cfg.command,
          args: cfg.args,
          env,
          cwd: runRoot,
          approvalMode: 'auto-read',
          commandPolicy: 'off',
          transport,
          onEvent: (e) => {
            if (e.k === 'agent_message') {
              text += e.delta;
              updateWorker({ phase: 'writing' });
              store().appendToMessage(sessionId, assistantId, e.delta);
            } else if (e.k === 'tool_call') {
              updateWorker({
                phase: 'tool',
                tool: {
                  id: e.toolCallId,
                  name: e.title ?? 'acp',
                  ...(e.summary ? { target: e.summary.slice(0, 80) } : {}),
                },
              });
            } else if (e.k === 'tool_call_update' && e.status === 'completed') {
              updateWorker({ phase: 'thinking', tool: null });
            } else if (e.k === 'plan') {
              updateWorker({ phase: 'thinking' });
            }
          },
          requestPermission: async (request) => {
            const decision = autoPermissionOutcome('auto-read', request, 'off');
            return decision?.outcome === 'selected' ? decision.optionId : null;
          },
        });
        updateWorker({ phase: 'thinking' });
        const res = await handle.prompt(promptText);
        clearWorkerTimeout();
        if (ctrl.signal.aborted) {
          teamStore().end(
            workerRunId,
            timedOut ? 'error' : 'aborted',
            timedOut
              ? `worker timed out after ${Math.round(TEAM_WORKER_TIMEOUT_MS / 1000)}s`
              : undefined,
          );
          return {
            text: '',
            steps: 1,
            error: timedOut
              ? `worker timed out after ${Math.round(TEAM_WORKER_TIMEOUT_MS / 1000)}s`
              : 'cancelled',
          };
        }
        cleanBlankAssistantMessages(sessionId, [assistantId]);
        const capped = capSubagentResult(text || `(ACP agent: ${res.stopReason})`);
        updateWorker({ steps: 1 });
        teamStore().end(workerRunId, 'done');
        return { text: capped.text, steps: 1 };
      } catch (err) {
        clearWorkerTimeout();
        cleanBlankAssistantMessages(sessionId, [assistantId]);
        const message = err instanceof Error ? err.message : String(err);
        teamStore().end(workerRunId, 'error', message);
        teamAbortControllers.delete(workerRunId);
        return { text: '', steps: 0, error: message };
      } finally {
        ctrl.signal.removeEventListener('abort', onAbort);
        ctrl.signal.removeEventListener('abort', abortFromParent);
        teamAbortControllers.delete(workerRunId);
        try {
          await handle?.dispose();
        } catch {
          // dispose hatası sessiz.
        }
      }
    }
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
      let resumedWorkerState: AgentRunState | undefined;
      if (req.resume) {
        try {
          const parsed = JSON.parse(req.resume.runState) as AgentRunState;
          if (parsed && Array.isArray(parsed.msgs)) resumedWorkerState = parsed;
        } catch {
          resumedWorkerState = undefined;
        }
        if (!resumedWorkerState) {
          return fail(t('team.workerResumeFailed', { agent: profile.name }));
        }
      }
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
          // Worker'lar global ajan adım ayarını kullanır (0 = sınırsız).
          maxSteps: settings.agentMaxSteps,
          systemPrompt: workerSystemPrompt || undefined,
          workspaceRoot: workerRoot,
          approvalMode: workerApprovalMode(profile, runApprovalMode),
          ...(teamBudget ? { budget: teamBudget, price: settings.prices[profile.model] } : {}),
          signal: ctrl.signal,
          params: settings.modelParams[profile.model],
          // Worker'lar üst oturumun düşünme düzeyini devralır (kendi modeline kırpılır).
          thinkingLevel: resolveThinkingLevel(
            getModel(profile.model, settings.customModels),
            store().sessions.find((s) => s.id === sessionId)?.thinkingLevel,
            settings,
          ),
          thinkingBudgets: settings.thinkingBudgets,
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
                  target: toolTarget(String(e.call.name), e.call.args as Record<string, unknown>),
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
        resumedWorkerState,
      );
      // D1: worker başladı — günlük yalnız runId/worktree bilgisini tutar;
      // güvenli onay durağına (needs-approval) gelene kadar runState yok.
      req.onState?.({
        runId: workerRunId,
        ...(wtBranch ? { branch: wtBranch } : {}),
        ...(wtPath ? { worktreePath: wtPath } : {}),
      });
      let result = await workerRun.step();
      // B1 — run-scoped onay: worker `needs-approval` ile durduğunda kart
      // **lead'e değil bu worker'a** bağlanır. Onay id'leri worker'ın
      // `agentId`/`runId`'si ve kendi `runState`'iyle kuyruğa yazılır;
      // karar gelince yalnız bu koşunun `resolve`'u sürer. Kullanıcı
      // kararı beklenirken duvar saati zaman aşımı işlemez. `onPending`
      // yoksa (UI'a bağlanamayan başsız çağıran) eski daraltma davranışı:
      // eyleme dönük bildirimle dur.
      while (result.kind === 'needs-approval') {
        if (!onPending) {
          const names = result.pending.map((c) => String(c.name));
          const message = workerApprovalNotice(profile.name, names);
          teamStore().end(workerRunId, 'error', message);
          return { text: '', steps: 0, error: message };
        }
        clearWorkerTimeout();
        const pendingCalls = result.pending;
        const workerRunState = workerRun.serialize();
        // M1: yeniden kuyruğa yazarken mevcut kartın `createdAt`'ini koru
        // (kart sırası zıplamasın; INSERT OR REPLACE eski satırı siler).
        let prevById = new Map<string, number>();
        try {
          prevById = new Map(
            (await listApprovals(sessionId)).map((a) => [a.id, a.createdAt] as const),
          );
        } catch {
          // Kuyruk okunamazsa yeni zaman damgası kullanılır.
        }
        const bases = await captureApprovalBases(workerRoot, pendingCalls);
        for (const call of pendingCalls) {
          try {
            const base = bases[String(call.id)];
            await queueApproval({
              id: call.id,
              sessionId,
              call,
              createdAt: prevById.get(call.id) ?? Date.now(),
              runState: workerRunState,
              agentId: profile.id,
              runId: workerRunId,
              ...(base !== undefined ? { baseContent: base } : {}),
            });
          } catch (error) {
            // Kalıcı onay kuyruğu worker'ın durmasını gerektirmez; bellek
            // yedeği yeter. Yine de loglanır.
            logError('agent.approval.persist.failed', {
              error: error instanceof Error ? error.message : String(error),
            });
          }
        }
        outstandingApprovalIds = pendingCalls.map((c) => String(c.id));
        // D1: onay durağı günlüğe yazılır → restart'ta worker bu
        // runState ile kaldığı yerden sürer (kart yeniden düşer).
        req.onState?.({
          runId: workerRunId,
          runState: workerRunState,
          ...(wtBranch ? { branch: wtBranch } : {}),
          ...(wtPath ? { worktreePath: wtPath } : {}),
        });
        const firstPending = pendingCalls[0];
        updateWorker({
          phase: 'awaiting_approval',
          tool: firstPending
            ? {
                id: String(firstPending.id),
                name: String(firstPending.name),
                target: toolTarget(
                  String(firstPending.name),
                  firstPending.args as Record<string, unknown>,
                ),
              }
            : null,
        });
        // Kartları UI'a **worker etiketiyle ekle** (lead listesini ezmez).
        onPending(pendingCalls, profile.id);
        // Kararlar workerApprovalGate üzerinden gelir; iptal/zaman aşımı
        // sözü reddeder ve catch bloğu temizliği yapar.
        const decisions = await workerApprovalGate.register(
          { sessionId, runId: workerRunId, ids: outstandingApprovalIds },
          ctrl.signal,
        );
        outstandingApprovalIds = [];
        // Karar geldi: worker artık güvenli duraklamada değil → eski
        // pending'li runState günlükten düşürülür (yazma görevi yarıda
        // kesilirse otomatik tekrar edilmesin).
        req.onState?.({
          runId: workerRunId,
          ...(wtBranch ? { branch: wtBranch } : {}),
          ...(wtPath ? { worktreePath: wtPath } : {}),
        });
        armTimeout();
        result = await workerRun.resolve(decisions);
      }
      // Zaman aşımı yalnız worker koşusunu kapsar; sonraki worktree
      // commit/merge adımları kendi hata yollarına sahiptir.
      clearWorkerTimeout();
      workerHandler.flush();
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
              preview = await gitApi.teamMergePreview(runRoot, wtBranch);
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
      clearWorkerTimeout();
      // B1: karara bağlanmamış worker onayları kuyrukta kalmasın (iptal/
      // zaman aşımı/hata). Stale id'lere sonradan tıklansa kapı yutar.
      await discardOutstandingApprovals();
      workerHandler.flush();
      // A3 — commit'lenmemiş worktree temizlenir (iptal/hata/değişiklik
      // yok). Commit hatasında (`wtKeep`) worktree yetim olarak kalır.
      if (wtBranch && wtPath && !wtCommitted && !wtKeep) {
        try {
          await gitApi.teamWorktreeRemove(runRoot, wtPath, wtBranch, true, true);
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
    const wtPath = teamWorktreePathForBranch(runRoot, branch);
    if (!wtPath) return { status: 'error', message: 'invalid team branch' };
    try {
      const r = await gitApi.teamMerge(runRoot, branch, wtPath);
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

  return { runTeamWorker, mergeTeamWorker };
}
