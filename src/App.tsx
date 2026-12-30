import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import Titlebar from './components/Titlebar';
import Sidebar from './components/Sidebar';
import Terminal from './components/Terminal';
import InputBar from './components/InputBar';
import ConfirmDialog from './components/ConfirmDialog';
import Rail from './components/Rail';
import type { WorkspaceView } from './components/Rail';

// Ağır yüzeyler ilk ihtiyaçta yüklenir (başlangıç paketi tek chunk olmasın).
const SettingsModal = lazy(() => import('./components/SettingsModal'));
const StatsScreen = lazy(() => import('./components/StatsScreen'));
const SnapshotsModal = lazy(() => import('./components/SnapshotsModal'));
const RightDock = lazy(() => import('./components/dock/RightDock'));
const AgentManager = lazy(() => import('./components/AgentManager'));
import ToastHost from './components/Toast';
import UpdateNotice from './components/UpdateNotice';
import { showToast } from './lib/toast';
import { useStream } from './hooks/useStream';
import { getActiveAgentRun, isDelegationRecoveryActive, useAgent } from './hooks/useAgent';
import { resetKeyHistory } from './hooks/useKeyHistory';
import { cycleAgentMode } from './lib/engine/agentModes';
import { toast } from './lib/toast';
import { useWorkspaceStore } from './store/workspace';
import { useAgentActivityStore } from './store/agentActivity';
import { useTeamActivityStore } from './store/teamActivity';
import { listSkills, unknownSkillTokens } from './lib/engine/skills';
import { reloadSkillsFromDisk } from './lib/engine/skillFiles';
import { applyPendingPatch, listPending, undoLastPatch } from './lib/engine/tools/patch';
import {
  createSnapshot,
  deleteSnapshot,
  formatSnapshotLine,
  listSnapshots,
  restoreSnapshot,
} from './lib/engine/tools/snapshot';
import { listApprovals, restoreApprovals, takeApproval } from './lib/engine/approvals';
import { captureApprovalBases } from './lib/engine/approvalBase';
import type { PendingApproval } from './lib/engine/approvals';
import type { ApprovalMode, ToolCall } from './lib/engine/types';
import { summarizeWorkspace } from './lib/engine/context';
import { migrateLegacyToolOutputs } from './lib/engine/toolOutput';
import { clearMemo } from './lib/engine/compactionMemo';
import { dropSessionInsights } from './lib/sessionInsightsCache';
import { appendMemory, buildRepoContext, clearRepoContextCache } from './lib/engine/repoContext';
import { checkRootExists, pickWorkspaceFolder, validateRootInput } from './lib/workspace';
import { UNSCOPED, isInScope, runRootForSession, scopeOfSession } from './lib/workspaceScope';
import { nextSessionInGroupOrder } from './lib/sidebarRows';
import {
  bootOwnsSelection,
  resolveBootActiveAfterDb,
  shouldApplyDbSnapshot,
} from './lib/bootSession';
import { isTauri } from './lib/tauri';
import { recentLogs } from './lib/logger';
import { buildDiagnosticReport, listCrashReports } from './lib/crashReports';
import {
  perfDisable,
  perfEnable,
  perfMark,
  perfReportLines,
  perfReset,
  perfSetExtrasSource,
  type ProcessMemoryReport,
} from './lib/perf';
import { compactSessionMessagesDetailed } from './lib/engine/compact';
import {
  compactBusyLine,
  compactDoneLine,
  compactEmptySummaryLine,
  compactForceHintLine,
  compactMeasure,
  compactNotNeededLine,
  compactNothingToDropLine,
  compactUsageLine,
  parseCompactArgs,
} from './lib/compactCommand';
import { makeSummarizeFn, summarizerConfig } from './lib/summarize';
import {
  buildExportMarkdown,
  buildSessionBackup,
  handleSlashCommand,
  parseSessionBackup,
  type CommandContext,
} from './lib/commands';
import {
  commandPolicyLabelKey,
  isCommandPolicyLoosening,
  parseCommandPolicyArg,
} from './lib/engine/commandPolicy';
import { runGitCommand } from './lib/git/commands';
import { describeInterrupted, findInterruptedDelegations } from './lib/teamRecovery';
import { findOrphanTeamWorktrees } from './lib/engine/teamWorktree';
import { gitApi } from './lib/git/api';
import { useGitStore } from './store/git';
import { useDockStore } from './store/dock';
import { copyText } from './lib/clipboard';
import {
  createSessionPersister,
  loadSessionsFromDb,
  sweepRetentionOnce,
  readAuditLog,
  saveSessionsToDb,
  sqlError,
} from './lib/db';
import type { AgentMode, ExtraLine, Provider, Session } from './types';
import type { RetryInfo } from './lib/providers/common';
import { createId, isSessionArchived, useSessionStore } from './store/session';
import { sessionMessageCountOf } from './lib/sessionArchive';
import { MAX_EXTRAS_PER_SESSION, capExtras } from './lib/extrasCap';
import {
  hydrateSessionImages,
  isImageRef,
  refImagesAsync,
  refSessionImages,
} from './lib/imageDepot';
import { DEFAULT_MODELS, useSettingsStore } from './store/settings';
import { APP_VERSION } from './lib/appInfo';
import {
  checkForUpdate,
  compactNotes,
  formatBytes,
  openReleasePage,
  releasePageUrl,
  shouldCheckNow,
  shouldNotify,
  updateSupport,
  type UpdateInfo,
} from './lib/update';
import { useUpdateStore } from './store/update';
import { ALL_MODELS, getCapabilitiesForModel, getModel, hasProviderKey } from './lib/providers';
import { isStale } from './lib/providers/modelsDev';
import { useT } from './lib/i18n';
import { resolveLocale, setLocale } from './lib/i18n/core';
import { applyAppearance } from './lib/appearance';
import { markBootReady } from './lib/splash';

function downloadFile(text: string, filename: string, mime: string): void {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function stampedFilename(prefix: string, ext: string): string {
  const d = new Date();
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
  return `${prefix}-${stamp}.${ext}`;
}

/** Genel onay isteği — App kökündeki tek ConfirmDialog instance'ını sürer. */
interface ConfirmRequest {
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel: string;
  danger?: boolean;
  initialFocus?: 'confirm' | 'cancel';
  onConfirm: () => void;
  /** Kutu iptal ile kapanırsa (promise tabanlı onaylar için). */
  onCancel?: () => void;
}

/** Geçici retry satırının sabit kimliği (extras içinde tek satır). */
const RETRY_LINE_ID = 'retry-status';

interface RetryState {
  sessionId: string;
  nextAttempt: number;
  maxAttempts: number;
  /** Geri sayımın biteceği zaman (epoch ms). */
  until: number;
}

export default function App() {
  const t = useT();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [statsOpen, setStatsOpen] = useState(false);
  const [snapshotsOpen, setSnapshotsOpen] = useState(false);
  const [extrasBySession, setExtrasBySession] = useState<Record<string, ExtraLine[]>>({});
  const [retryState, setRetryState] = useState<RetryState | null>(null);
  /** Terminal araması kapanınca giriş alanına odak döner (InputBar yayını). */
  const inputFocus = useRef<(() => void) | null>(null);
  /** Genel onay isteği — ConfirmDialog uygulama kökünde tek instance. */
  const [confirmReq, setConfirmReq] = useState<ConfirmRequest | null>(null);

  /**
   * Promise tabanlı onay köprüsü (Git paneli/komutları için). Aynı
   * `ConfirmDialog` instance'ını kullanır; iptal `false` ile çözülür.
   */
  const askConfirm = useCallback(
    (req: Omit<ConfirmRequest, 'onConfirm' | 'onCancel'>) =>
      new Promise<boolean>((resolve) => {
        setConfirmReq({
          ...req,
          onConfirm: () => resolve(true),
          onCancel: () => resolve(false),
        });
      }),
    [],
  );
  const [clearedBefore, setClearedBefore] = useState<Record<string, number>>({});
  const [pendingBySession, setPendingBySession] = useState<Record<string, PendingApproval[]>>({});
  const bootedRef = useRef(false);
  /** Açılış yüklemesi (oturumlar/DB) bitti mi — Agent Manager yükleniyor durumu için. */
  const [booted, setBooted] = useState(false);
  /** Aynı anda birden fazla güncelleme kontrolü/indirmesi çalışmasın. */
  const updateInFlightRef = useRef(false);
  /** Son bulunan güncelleme (`/update ignore` ve `/update open` için). */
  const lastUpdateRef = useRef<UpdateInfo | null>(null);
  // Faz 7: önceki oturum id'leri (silinen oturumların compaction hafızası için).
  const prevSessionIdsRef = useRef<Set<string>>(new Set());
  const { send, abort: abortStream } = useStream();
  const { sendAgent, resolvePending, restorePendingRuns, abort: abortAgent } = useAgent();
  /**
   * İptal ACTIVE oturuma yöneliktir: başka bir konuşma akıyorsa bu konuşmanın
   * durdurulması o akışı kesmemeli.
   */
  const abort = useCallback(() => {
    const id = useSessionStore.getState().activeSessionId;
    abortStream(id ?? undefined);
    abortAgent(id ?? undefined);
  }, [abortStream, abortAgent]);

  /**
   * Agent Manager kartındaki "Durdur" — aktif oturumdan bağımsız, belirtilen
   * oturumun akışını keser (stream + agent aynı kimlikle).
   */
  const abortSession = useCallback(
    (sessionId: string) => {
      abortStream(sessionId);
      abortAgent(sessionId);
    },
    [abortStream, abortAgent],
  );

  const activeId = useSessionStore((s) => s.activeSessionId);
  /** Ana kolon görünümü: sohbet veya Agent Manager (rail'den geçiş). */
  const [view, setView] = useState<WorkspaceView>('chat');
  /**
   * Faz 2: tüm `sessions` dizisine abone olmak her token'da App'i (dolayısıyla
   * Sidebar'ı) uyandırıyordu. App yalnız aktif oturumu ve oturum
   * kimlik listesini izler.
   */
  const session = useSessionStore(
    (s) => s.sessions.find((x) => x.id === s.activeSessionId) ?? null,
  );
  const sessionIds = useSessionStore(useShallow((s) => s.sessions.map((x) => x.id)));
  /** Arşivlenen oturumların geçici extras'ı bellekte tutulmaz (RAM). */
  const archivedSessionIds = useSessionStore(
    useShallow((s) => s.sessions.filter(isSessionArchived).map((x) => x.id)),
  );
  /** Akış durumu OTURUM bazlıdır — başka konuşma akıyorsa burası false kalır. */
  const streaming = useSessionStore((s) =>
    activeId ? s.streamingSessions[activeId] === true : false,
  );
  /** Herhangi bir oturum/ajan/worker meşgul mü — ortam arka plan animasyonlarını sürer. */
  const anyStreaming = useSessionStore((s) => Object.keys(s.streamingSessions).length > 0);
  const anyAgentBusy = useAgentActivityStore((s) => Object.keys(s.activities).length > 0);
  const anyTeamBusy = useTeamActivityStore((s) =>
    Object.values(s.runs).some((r) => r.status === 'running'),
  );
  const fontSize = useSettingsStore((s) => s.fontSize);
  const clockFormat = useSettingsStore((s) => s.clockFormat);
  const showTimestamps = useSettingsStore((s) => s.showTimestamps);
  const language = useSettingsStore((s) => s.language);
  const contrast = useSettingsStore((s) => s.contrast);
  const uiFont = useSettingsStore((s) => s.uiFont);
  const chatBackground = useSettingsStore((s) => s.chatBackground);
  const chatBackgroundColor = useSettingsStore((s) => s.chatBackgroundColor);
  const chatBackgroundOpacity = useSettingsStore((s) => s.chatBackgroundOpacity);
  const chatBackgroundBlur = useSettingsStore((s) => s.chatBackgroundBlur);
  const backgroundImage = useSettingsStore((s) => s.backgroundImage);
  const motionLevel = useSettingsStore((s) => s.motionLevel);
  const messageAnimation = useSettingsStore((s) => s.messageAnimation);
  const wsRoot = useWorkspaceStore((s) => s.root);
  const dockOpen = useDockStore((s) => s.open);

  /**
   * Workspace değişince Git durumunu bir kez tespit et — panel kapalıyken de
   * durum çubuğundaki branch rozeti dolu olsun. Panel açıkken kendi
   * polling'i devralır.
   */
  useEffect(() => {
    if (!wsRoot) {
      useGitStore.getState().reset();
      return;
    }
    void useGitStore.getState().refresh(wsRoot);
  }, [wsRoot]);

  /**
   * Faz 7: extras cap — sayaç pushExtra içinde senkron tutulur (aynı tick'te
   * art arda gelen eklemelerde bile ilk-kırpma anı doğru görülür); uyarı
   * bayrağı oturum başına tektir (`clearView` sayacı sıfırlar, bayrağı bırakmaz).
   */
  const extrasCountRef = useRef<Map<string, number>>(new Map());
  const extrasCappedRef = useRef<Set<string>>(new Set());
  /**
   * P0.2: aynı araç kartına ait satırlar (canlı exec çıktısı) tek kayıtta
   * güncellenir. Aksi halde saniyede onlarca parça extras cap'ini doldurup
   * eski kartları siliyordu.
   */
  const toolLineIdsRef = useRef<Map<string, Set<string>>>(new Map());

  const pushExtra = useCallback(
    (sessionId: string, line: Omit<ExtraLine, 'id' | 'ts'>) => {
      const full: ExtraLine = { ...line, id: createId(), ts: Date.now() };
      // Aynı tool id'si daha önce eklendiyse yeni satır sayma (upsert).
      let isNewToolLine = true;
      if (line.tool) {
        let ids = toolLineIdsRef.current.get(sessionId);
        if (!ids) {
          ids = new Set();
          toolLineIdsRef.current.set(sessionId, ids);
        }
        isNewToolLine = !ids.has(line.tool.id);
        if (isNewToolLine) ids.add(line.tool.id);
      }
      const count = isNewToolLine
        ? (extrasCountRef.current.get(sessionId) ?? 0) + 1
        : (extrasCountRef.current.get(sessionId) ?? 0);
      extrasCountRef.current.set(sessionId, count);
      // Uyarı kararı + ek satır updater DIŞINDA: StrictMode'da updater iki kez
      // çalışır; yan etkisiz saf kalması gerekir.
      const firstCap =
        isNewToolLine && count > MAX_EXTRAS_PER_SESSION && !extrasCappedRef.current.has(sessionId);
      if (firstCap) extrasCappedRef.current.add(sessionId);
      const warn: ExtraLine | null = firstCap
        ? { id: createId(), ts: Date.now(), type: 'sys', content: t('extrasCapped') }
        : null;
      setExtrasBySession((prev) => {
        const arr = prev[sessionId] ?? [];
        if (line.tool) {
          const idx = arr.findIndex((x) => x.tool?.id === line.tool!.id);
          if (idx >= 0) {
            const before = arr[idx];
            const tool = {
              ...before.tool!,
              ...line.tool,
              // Akış parçaları boş args gönderir; özgün args korunur.
              args: line.tool.args || before.tool!.args,
              output: line.tool.output ?? before.tool!.output,
            };
            const next = arr.slice();
            next[idx] = { ...before, type: line.type, content: line.content, tool };
            return { ...prev, [sessionId]: capExtras(next) };
          }
        }
        const next = [...arr, full, ...(warn ? [warn] : [])];
        return { ...prev, [sessionId]: capExtras(next) };
      });
    },
    [t],
  );

  /** Retry geri sayım satırını ekler/günceller (extras cap'ine sayılmaz). */
  const upsertRetryLine = useCallback((sessionId: string, content: string) => {
    setExtrasBySession((prev) => {
      const arr = prev[sessionId] ?? [];
      const idx = arr.findIndex((x) => x.id === RETRY_LINE_ID);
      if (idx >= 0) {
        const next = arr.slice();
        next[idx] = { ...next[idx], content, ts: Date.now() };
        return { ...prev, [sessionId]: next };
      }
      const next = [...arr, { id: RETRY_LINE_ID, ts: Date.now(), type: 'warn' as const, content }];
      return {
        ...prev,
        [sessionId]: capExtras(next),
      };
    });
  }, []);

  const clearRetry = useCallback((sessionId: string) => {
    setRetryState((prev) => (prev?.sessionId === sessionId ? null : prev));
    setExtrasBySession((prev) => {
      const arr = prev[sessionId];
      if (!arr || !arr.some((x) => x.id === RETRY_LINE_ID)) return prev;
      return { ...prev, [sessionId]: arr.filter((x) => x.id !== RETRY_LINE_ID) };
    });
  }, []);

  /** Retry bilgisini oturum bazında gösterir; `null` satırı temizler. */
  const reportRetry = useCallback(
    (sessionId: string, info: RetryInfo | null) => {
      if (!info) {
        clearRetry(sessionId);
        return;
      }
      setRetryState({
        sessionId,
        nextAttempt: info.nextAttempt,
        maxAttempts: info.maxAttempts,
        until: Date.now() + info.delayMs,
      });
    },
    [clearRetry],
  );

  // Saniyede iki kez güncelle: geri sayım "4 sn → 3 sn…" görünür.
  useEffect(() => {
    if (!retryState) return;
    const tick = () => {
      const seconds = Math.max(0, Math.ceil((retryState.until - Date.now()) / 1000));
      upsertRetryLine(
        retryState.sessionId,
        t('status.retrying', {
          attempt: retryState.nextAttempt,
          total: retryState.maxAttempts,
          seconds,
        }),
      );
    };
    tick();
    const id = window.setInterval(tick, 500);
    return () => window.clearInterval(id);
  }, [retryState, t, upsertRetryLine]);

  /** Onay kartındaki "bu komutu her zaman çalıştır" kutusu -> allowlist. */
  const handleAlwaysAllow = useCallback((_sessionId: string, command: string) => {
    const line = command.trim();
    if (!line) return;
    const st = useSettingsStore.getState();
    if (st.customAllowList.includes(line)) return;
    st.setCustomAllowList([...st.customAllowList, line]);
  }, []);

  const clearView = useCallback((sessionId: string) => {
    extrasCountRef.current.set(sessionId, 0);
    toolLineIdsRef.current.delete(sessionId);
    extrasCappedRef.current.delete(sessionId);
    setExtrasBySession((prev) => ({ ...prev, [sessionId]: [] }));
    setClearedBefore((prev) => ({ ...prev, [sessionId]: Date.now() }));
  }, []);

  const setPending = useCallback((sessionId: string, pending: PendingApproval[]) => {
    setPendingBySession((prev) => ({ ...prev, [sessionId]: pending }));
  }, []);

  /**
   * B1 — onay kartlarını oturuma **birleştirerek** ekler. Worker kartı
   * (`agentId` verilir) lead'in kartlarını ezmez; aynı id yeniden gelirse
   * (M1 `createdAt` korunur) yalnız o kart tazelenir.
   */
  const mergePending = useCallback((sessionId: string, pending: ToolCall[], agentId?: string) => {
    const next: PendingApproval[] = pending.map((c) => ({
      id: c.id,
      sessionId,
      call: c,
      createdAt: Date.now(),
      ...(agentId ? { agentId } : {}),
    }));
    setPendingBySession((prev) => {
      const existing = prev[sessionId] ?? [];
      const nextIds = new Set(next.map((p) => p.id));
      return {
        ...prev,
        [sessionId]: [...existing.filter((p) => !nextIds.has(p.id)), ...next],
      };
    });
    // propose_patch kartında gerçek eski/yeni diff için mevcut dosyayı yakala.
    if (pending.some((c) => c.name === 'propose_patch')) {
      const session = useSessionStore.getState().sessions.find((s) => s.id === sessionId);
      const root = runRootForSession(session, useWorkspaceStore.getState().root);
      if (root) {
        void captureApprovalBases(root, pending).then((bases) => {
          if (Object.keys(bases).length === 0) return;
          setPendingBySession((prev) => {
            const list = prev[sessionId];
            if (!list) return prev;
            return {
              ...prev,
              [sessionId]: list.map((p) =>
                p.baseContent === undefined && bases[p.id] !== undefined
                  ? { ...p, baseContent: bases[p.id] }
                  : p,
              ),
            };
          });
        });
      }
    }
  }, []);

  /** M1: kuyruktan yalnız verilen id'leri düşürür — functional update, yarış
   *  durumunda stale closure'ın eski kartı geri getirmesini önler. */
  const dropPending = useCallback((sessionId: string, ids: Set<string>) => {
    setPendingBySession((prev) => ({
      ...prev,
      [sessionId]: (prev[sessionId] ?? []).filter((p) => !ids.has(p.id)),
    }));
  }, []);

  /**
   * M1 — per-kart onay: `id` verilirse **yalnız** o bekleyen çağrı çözülür;
   * `id` yoksa tümü ("Tümünü onayla" düğmesi ve /apply `all`).
   *
   * Eski `handleApproveAll` her kartın düğmesine bağlıydı → tek tıkla bir
   * turdaki TÜM çağrılar (gizli kalmış bir `git push` dahil) çalışıyordu.
   */
  const handleApprove = useCallback(
    async (sessionId: string, id?: string) => {
      const pend = pendingBySession[sessionId] ?? [];
      if (pend.length === 0) return;
      const target = id ? pend.filter((p) => p.id === id) : pend;
      if (target.length === 0) return;
      const resolvedIds = new Set(target.map((p) => p.id));
      // Yalnız çözülenler kuyruktan düşer; diğer bekleme kartta KALIR.
      dropPending(sessionId, resolvedIds);
      const err = await resolvePending(
        sessionId,
        target.map((p) => ({ id: p.id, approved: true })),
        (line) => pushExtra(sessionId, line),
        (next: ToolCall[], agentId?: string) => mergePending(sessionId, next, agentId),
        (info) => reportRetry(sessionId, info),
      );
      if (err) pushExtra(sessionId, { type: 'err', content: err });
    },
    [pendingBySession, resolvePending, pushExtra, mergePending, dropPending, reportRetry],
  );

  /** M1: `id` yoksa tümü (toplu reddetme — Esc de buradan gelir, güvenli taraf). */
  const handleReject = useCallback(
    async (sessionId: string, id?: string) => {
      const pend = pendingBySession[sessionId] ?? [];
      if (pend.length === 0) return;
      const target = id ? pend.filter((p) => p.id === id) : pend;
      if (target.length === 0) return;
      const resolvedIds = new Set(target.map((p) => p.id));
      dropPending(sessionId, resolvedIds);
      const err = await resolvePending(
        sessionId,
        target.map((p) => ({ id: p.id, approved: false })),
        (line) => pushExtra(sessionId, line),
        (next: ToolCall[], agentId?: string) => mergePending(sessionId, next, agentId),
        (info) => reportRetry(sessionId, info),
      );
      if (err) pushExtra(sessionId, { type: 'err', content: err });
    },
    [pendingBySession, resolvePending, pushExtra, mergePending, dropPending, reportRetry],
  );

  /**
   * Faz 4 — sessiz kapsam geçişi (çok-köklü çalışma).
   *
   * Karar 3 kilidi **kaldırıldı**: koşan turlar kendi kökünü taşır
   * (`runRootForSession` → `workspaceRoot`), yazma kilidi kök kapsamlıdır;
   * burada değişen tek şey aktif görünümdür. Bu yüzden streaming/bekleyen
   * onay varken de geçiş serbesttir.
   *
   * Dönüş: `false` → yol geçersiz ya da klasör diskte yok (çağıran uyarı basar).
   * Boş/`''` kapsam = **genel kova**: workspace kaldırılır, o kovanın oturumu açılır.
   */
  const switchWorkspace = useCallback(async (rootInput: string): Promise<boolean> => {
    const raw = typeof rootInput === 'string' ? rootInput.trim() : '';
    if (!raw) {
      useWorkspaceStore.getState().clearWorkspace();
      useSessionStore.getState().ensureActiveForScope('');
      return true;
    }
    const check = validateRootInput(raw);
    if (!check.ok) return false;
    // Varlık kontrolü: silinmiş klasöre geçilmez (koşu yanlış kökte başlamasın).
    if (!(await checkRootExists(check.root))) return false;
    // Kapsam geçişi: skill'ler ev dizininde (`~/.macrocode/skills`) yaşadığı
    // için registry burada temizlenmez — aynı küme tüm projelerde geçerlidir.
    useWorkspaceStore.getState().setWorkspace(check.root, check.label);
    // Eski artifact'ler ilk fırsatta temp konumuna taşınır; geçişi bloklamaz.
    void migrateLegacyToolOutputs(check.root).catch(() => {});
    // O klasörün son aktif oturumuna dönülür (yoksa temiz bir oturum açılır).
    useSessionStore.getState().ensureActiveForScope(check.root);
    return true;
  }, []);

  /**
   * `/root` tek yol: klasör diyaloğu (arg boş), `off`, `1..5` (son klasörler)
   * veya elle yol — hepsi aynı doğrulama + apply katmanından geçer.
   * UI rozetleri de buraya bağlanır (sessionId verilmezse aktif session).
   *
   * Faz 4: geçişin kendisi `switchWorkspace`'e devredildi; burası yalnız
   * kullanıcıya görünen hata/bilgi satırlarını üretir.
   */
  const applyRoot = useCallback(
    async (raw: string, sessionId: string, opts: { silent?: boolean } = {}): Promise<boolean> => {
      const check = validateRootInput(raw);
      if (!check.ok) {
        if (!opts.silent) pushExtra(sessionId, { type: 'err', content: t(check.key) });
        return false;
      }
      const ok = await switchWorkspace(check.root);
      if (!ok) {
        if (!opts.silent) {
          pushExtra(sessionId, {
            type: 'err',
            content: t('commands.workspaceNotFound', { path: check.root }),
          });
        }
        return false;
      }
      if (!opts.silent) {
        // Bilgi satırı **yeni** aktif oturuma yazılır.
        const afterSwitch = useSessionStore.getState().activeSessionId ?? sessionId;
        pushExtra(afterSwitch, {
          type: 'sys',
          content: t('commands.workspaceSet', { label: check.label, path: check.root }),
        });
      }
      return true;
    },
    [t, pushExtra, switchWorkspace],
  );

  /**
   * Herhangi bir oturumu **kendi kapsamına geçerek** açar (çok-köklü köprü).
   *
   * Faz 4: eski `openSessionInScope`'nun sadeleşmiş hâli — kapsam kapısı ve
   * karar 3 kilidi yok. Kapsam farklıysa (ve klasör diskte varsa) sessizce
   * o köke geçilir; sohbetin kapsamı boş (klasörsüz eski kayıt) ise geçiş
   * gerekmez, yalnız açılır.
   *
   * `false` → oturum yok ya da hedef klasör artık diskte yok.
   */
  const openSessionAnywhere = useCallback(
    async (sessionId: string): Promise<boolean> => {
      const target = useSessionStore.getState().sessions.find((s) => s.id === sessionId) ?? null;
      if (!target) return false;
      const scope = scopeOfSession(target);
      if (!scope || isInScope(target, useWorkspaceStore.getState().root)) {
        // Kısa yol: köprü aktifleştirmeyi de üstlenir — çağıran yalnız başarıya bakar.
        // (Arşivli hedef panelde `restoreSession` ile açılır; burada dokunulmaz.)
        if (!isSessionArchived(target)) useSessionStore.getState().setActiveSession(sessionId);
        return true;
      }
      if (!(await switchWorkspace(scope))) return false;
      // Kapsam geçişi aktif oturumu değiştirmişti: hedefi yeniden aç.
      useSessionStore.getState().setActiveSession(sessionId);
      return true;
    },
    [switchWorkspace],
  );
  // Klavye efekti (Ctrl+Tab) bu köprüyü deps'e eklemeden çağırsın: kimlik
  // her render'da değişse bile ref güncel kalır, effect yeniden kurulmaz.
  const openSessionAnywhereRef = useRef(openSessionAnywhere);
  openSessionAnywhereRef.current = openSessionAnywhere;

  /**
   * Faz 4 — **belirtilen kapsamda** yeni oturum açar (Sidebar grup `+`'ı).
   *
   * `scopeInput` verilmezse açık kapsamda açılır (üstteki "Yeni oturum").
   * Kapsam gerçek bir klasörse önce oraya geçilir (grup vurgusu ve `/root`
   * tutarlılığı için) — varlık kontrolü başarısızsa oturum açılmaz.
   * Genel kova (`''`) açık workspace'i değiştirmez; oturum o kovaya yazılır.
   */
  const newSessionInWorkspace = useCallback(async (scopeInput?: string): Promise<boolean> => {
    const requested = scopeInput === undefined ? useWorkspaceStore.getState().root : scopeInput;
    const raw = typeof requested === 'string' ? requested.trim() : '';
    if (!raw) {
      // Genel kova: açık klasör bırakılır. Aksi halde klasörsüz oturum
      // `runRootForSession`'ın canlı kök kuralıyla o klasörde koşardı.
      useWorkspaceStore.getState().clearWorkspace();
      useSessionStore.getState().createSession(UNSCOPED);
      setView('chat');
      return true;
    }
    const check = validateRootInput(raw);
    if (!check.ok) return false;
    if (!(await checkRootExists(check.root))) return false;
    useWorkspaceStore.getState().setWorkspace(check.root, check.label);
    void migrateLegacyToolOutputs(check.root).catch(() => {});
    useSessionStore.getState().createSession(check.root);
    setView('chat');
    return true;
  }, []);

  const runRootCommand = useCallback(
    async (arg: string, sessionIdInput?: string) => {
      let sess = useSessionStore.getState().getActiveSession();
      if (!sess) sess = useSessionStore.getState().createSession();
      const sessionId = sessionIdInput ?? sess.id;
      const ws = useWorkspaceStore.getState();
      if (!arg) {
        // (a) Argümansız: Tauri'de yerel klasör diyaloğu aç.
        if (isTauri()) {
          const picked = await pickWorkspaceFolder();
          if (picked) {
            await applyRoot(picked, sessionId);
          } else {
            // İptal/eski plugin: mevcut workspace bilgiyi göster.
            pushExtra(sessionId, {
              type: 'sys',
              content: ws.root
                ? t('commands.workspaceInfo', { label: ws.label || ws.root, mode: ws.approvalMode })
                : t('commands.rootUsage'),
            });
          }
          return;
        }
        // (b) Tarayıcı-dev: diyaloğu yok — usage/bilgi göster.
        pushExtra(sessionId, {
          type: 'sys',
          content: ws.root
            ? t('commands.workspaceInfo', { label: ws.label || ws.root, mode: ws.approvalMode })
            : t('commands.rootUsage'),
        });
        return;
      }
      // (c) `off` → workspace kaldır (agent modu kapanır).
      // Faz 4: tek yol — `switchWorkspace('')` genel kovaya geçer (eski
      // kopyala-yapıştır `clearWorkspace` + `ensureActiveForScope` burada).
      if (arg === 'off') {
        await switchWorkspace('');
        pushExtra(useSessionStore.getState().activeSessionId ?? sessionId, {
          type: 'sys',
          content: t('commands.workspaceCleared'),
        });
        return;
      }
      // (d) `1..5` → son klasörlerden hızlı geçiş.
      const idxMatch = /^([1-5])$/.exec(arg);
      if (idxMatch) {
        const entry = (ws.recent ?? [])[Number(idxMatch[1]) - 1];
        if (!entry) {
          pushExtra(sessionId, {
            type: 'err',
            content: t('commands.workspaceRecentEmpty'),
          });
          return;
        }
        await applyRoot(entry.root, sessionId);
        return;
      }
      // (e) elle yol — aynı doğrulama.
      await applyRoot(arg, sessionId);
    },
    [t, applyRoot, pushExtra, switchWorkspace],
  );

  /** Güncelleme kontrolü — `/update` ve açılış kontrolü ortak yol. */
  const performUpdateCheck = useCallback(
    async (sessionId: string, opts: { silent?: boolean } = {}): Promise<UpdateInfo | null> => {
      if (updateInFlightRef.current) {
        if (!opts.silent) {
          pushExtra(sessionId, { type: 'sys', content: t('update.checkingShort') });
        }
        return null;
      }
      updateInFlightRef.current = true;
      if (!opts.silent) {
        pushExtra(sessionId, { type: 'sys', content: t('update.checking') });
      }
      try {
        const info = await checkForUpdate();
        useSettingsStore.getState().setLastUpdateCheck(Date.now());
        if (!info) {
          if (!opts.silent) {
            pushExtra(sessionId, {
              type: 'sys',
              content: t('update.upToDate', { current: APP_VERSION }),
            });
          }
          return null;
        }
        lastUpdateRef.current = info;
        if (!opts.silent) {
          pushExtra(sessionId, {
            type: 'sys',
            content: t('update.available', {
              version: info.version,
              current: info.currentVersion,
            }),
          });
          if (info.date) {
            pushExtra(sessionId, {
              type: 'sys',
              content: t('update.releasedAt', { date: info.date }),
            });
          }
          const notes = compactNotes(info.notes);
          if (notes) {
            pushExtra(sessionId, {
              type: 'sys',
              content: t('update.releaseNotes', { notes }),
            });
          }
        }
        return info;
      } catch (e) {
        if (!opts.silent) {
          pushExtra(sessionId, {
            type: 'err',
            content: t('update.checkFailed', {
              message: e instanceof Error ? e.message : String(e),
            }),
          });
        }
        return null;
      } finally {
        updateInFlightRef.current = false;
      }
    },
    [pushExtra, t],
  );

  /**
   * Güncellemeyi indirir + kurar.
   *
   * İlerleme ekranı `store/update.ts` tarafından sürülür (uygulama kökündeki
   * `UpdateNotice` bunu dinler). Terminal extras satırları aynı olaylardan
   * üretilir — akışın iki yerde ayrı ayrı ilerlememesi için tek kaynak kullanılır.
   */
  const runUpdateInstall = useCallback(
    async (sessionId: string, info: UpdateInfo) => {
      pushExtra(sessionId, {
        type: 'sys',
        content: t('update.installing', { version: info.version }),
      });
      const store = useUpdateStore.getState();
      // Yükleme ekranı hemen açılır; destek bilgisi çoğu zaman store'da hazır
      // (`/update check` veya açılış kontrolü `show` ile birlikte vermişti).
      store.show(info, store.support);
      void updateSupport().then((support) => {
        // Yalnız bildirim fazındaysa tamamla; kurulum başladıysa dokunma.
        if (useUpdateStore.getState().phase === 'available') {
          useUpdateStore.setState({ support });
        }
      });

      let lastPercent = -10;
      let lastAt = 0;
      await store.startInstall({
        onEvent: (e) => {
          if (e.kind === 'relaunching') {
            pushExtra(sessionId, { type: 'sys', content: t('update.relaunching') });
            return;
          }
          if (e.kind === 'failed') {
            pushExtra(sessionId, {
              type: 'err',
              content: t('update.installFailed', { message: e.message }),
            });
            const url = lastUpdateRef.current?.url;
            if (url) {
              pushExtra(sessionId, { type: 'sys', content: t('update.manualHint', { url }) });
            }
            return;
          }
          if (e.kind === 'finished') {
            pushExtra(sessionId, { type: 'sys', content: t('update.installed') });
            return;
          }
          const now = Date.now();
          if (e.percent < 0) {
            if (now - lastAt < 1000) return;
            lastAt = now;
            pushExtra(sessionId, {
              type: 'sys',
              content: t('update.downloadProgressUnknown', {
                downloaded: formatBytes(e.downloaded),
              }),
            });
            return;
          }
          // Her %10'da bir veya en fazla saniyede bir satır (terminal spam'i yok).
          if (e.percent < lastPercent + 10 && now - lastAt < 1000) return;
          lastPercent = e.percent;
          lastAt = now;
          pushExtra(sessionId, {
            type: 'sys',
            content: t('update.downloadProgress', {
              percent: e.percent,
              downloaded: formatBytes(e.downloaded),
              total: formatBytes(e.total),
            }),
          });
        },
      });
    },
    [pushExtra, t],
  );

  /** Faz 4: hata satırındaki "tekrar dene" aynı girdiyi yeniden gönderir. */
  const handleSendRef = useRef<((text: string, images?: string[]) => void) | null>(null);

  const handleSend = useCallback(
    async (text: string, images: string[] = []) => {
      const trimmed = text.trim();
      if (!trimmed && images.length === 0) return;
      let sess = useSessionStore.getState().getActiveSession();
      if (!sess) sess = useSessionStore.getState().createSession();
      const sessionId = sess.id;

      // --- Motor komutları (Faz C-G): eski handleSlashCommand'dan önce ---
      const low = trimmed.toLowerCase();
      if (low === '/audit' || low.startsWith('/audit ')) {
        const nRaw = trimmed.slice(6).trim();
        const n = nRaw ? Math.min(Math.max(parseInt(nRaw, 10) || 20, 1), 100) : 20;
        try {
          const rows = await readAuditLog(sessionId, n);
          if (rows.length === 0) {
            pushExtra(sessionId, { type: 'sys', content: t('commands.auditEmpty') });
          } else {
            for (const r of rows.reverse()) {
              const d = new Date(r.ts);
              const hh = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
              pushExtra(sessionId, {
                type: 'sys',
                content: `[${hh}] ${r.tool}(${r.argsPreview}) → ${r.decision}`.slice(0, 300),
              });
            }
          }
        } catch {
          pushExtra(sessionId, { type: 'err', content: t('commands.auditFailed') });
        }
        return;
      }
      if (low === '/compact' || low.startsWith('/compact ')) {
        const parsed = parseCompactArgs(trimmed.slice('/compact'.length));
        if (parsed.error) {
          pushExtra(sessionId, { type: 'err', content: compactUsageLine() });
          return;
        }
        const st = useSessionStore.getState();
        // Tur sürerken geçmiş yarı-akış halindedir; özetlemek bozuk bağlam üretir.
        if (st.isStreamingFor(sessionId) || getActiveAgentRun(sessionId)) {
          pushExtra(sessionId, { type: 'warn', content: compactBusyLine() });
          return;
        }
        const target = st.sessions.find((s) => s.id === sessionId);
        const msgs = target?.messages ?? [];
        if (msgs.length === 0) {
          pushExtra(sessionId, { type: 'sys', content: t('commands.compactNoMessages') });
          return;
        }
        const settings = useSettingsStore.getState();
        const modelId = target?.model || settings.currentModel;
        // Ölçüm göstergeyle aynı kaynaktan: kullanıcı "yeterli" cevabının
        // yanında gerçek doluluk ve eşiği görür (eskiden hiç sayı yoktu).
        const measure = compactMeasure(msgs, modelId, settings.customModels);
        if (!parsed.force && measure.used <= measure.limit) {
          pushExtra(sessionId, { type: 'sys', content: compactNotNeededLine(measure) });
          pushExtra(sessionId, { type: 'sys', content: compactForceHintLine() });
          return;
        }
        const cfg = summarizerConfig({
          currentProvider: target?.provider ?? settings.currentProvider,
          currentModel: modelId,
          summarizerProvider: settings.summarizerProvider,
          summarizerModel: settings.summarizerModel,
          apiKeys: settings.apiKeys,
          customModels: settings.customModels,
          baseUrlOverride: settings.baseUrlOverride,
        });
        if (!cfg) {
          pushExtra(sessionId, { type: 'err', content: t('commands.compactNoKey') });
          return;
        }
        try {
          pushExtra(sessionId, { type: 'sys', content: t('commands.compactRunning') });
          const outcome = await compactSessionMessagesDetailed(
            msgs,
            measure.limit,
            makeSummarizeFn(cfg),
            { force: parsed.force, actualTokens: measure.used },
          );
          // Sebep ayrışır: bölünecek mesaj yok (bilgi) ≠ özetleyici boş (hata).
          if (outcome.reason === 'nothing-to-drop') {
            pushExtra(sessionId, { type: 'sys', content: compactNothingToDropLine() });
            return;
          }
          if (outcome.reason === 'empty-summary') {
            pushExtra(sessionId, { type: 'err', content: compactEmptySummaryLine() });
            return;
          }
          if (outcome.reason !== 'ok') {
            pushExtra(sessionId, { type: 'sys', content: compactNotNeededLine(measure) });
            pushExtra(sessionId, { type: 'sys', content: compactForceHintLine() });
            return;
          }
          useSessionStore.setState((s) => ({
            usageRevision: s.usageRevision + 1,
            sessions: s.sessions.map((x) =>
              x.id === sessionId ? { ...x, messages: outcome.messages, updatedAt: Date.now() } : x,
            ),
          }));
          /**
           * Elle `/compact` özeti **transcript'in kendisine** yazılır (özet başa,
           * korunan kuyruk sona). Bu yüzden kalıcı geçmiş zaten doğrudur:
           * hafıza (`memo`) ve `Session.compaction` yazılmak yerine
           * **temizlenir**.
           *
           * Neden? Otomatik compaction özeti transcript'e yazılmaz, bu yüzden
           * `applyMemo` o özeti başa ekler. Elle özetlemede aynı yol kullanılırsa
           * özet hem `memo.items` hem oturumdan gelip **iki kez** görünür;
           * ayrıca memo eski `coveredIds`'i taşıdığı için yeni özet elenebilir.
           */
          clearMemo(sessionId);
          useSessionStore.getState().setCompaction(sessionId, null);
          pushExtra(sessionId, { type: 'sys', content: compactDoneLine(outcome) });
        } catch (e) {
          pushExtra(sessionId, {
            type: 'err',
            content: t('commands.compactFailed', {
              message: e instanceof Error ? e.message : String(e),
            }).slice(0, 300),
          });
        }
        return;
      }
      if (low === '/copy' || low.startsWith('/copy ')) {
        // /export'ın dosyasız ikizi: transkript panoya (varsayılan md, [json]).
        const active = useSessionStore.getState().getActiveSession();
        if (!active || active.messages.length === 0) {
          pushExtra(sessionId, { type: 'warn', content: t('commands.copyEmpty') });
          return;
        }
        const copyArg = trimmed.slice(5).trim().toLowerCase();
        // Faz 10: JSON yedeğe görseller data URL olarak girmeli (referans değil).
        const backupSource = copyArg === 'json' ? await hydrateSessionImages(active) : active;
        const text =
          copyArg === 'json' ? buildSessionBackup(backupSource) : buildExportMarkdown(backupSource);
        const ok = await copyText(text);
        pushExtra(sessionId, {
          type: ok ? 'sys' : 'err',
          content: ok ? t('commands.copyDone') : t('commands.copyFailed'),
        });
        return;
      }
      if (low === '/perf' || low.startsWith('/perf ')) {
        // Faz 0: baseline ölçüm raporu. `on` bayrağı kalıcı yazar.
        const action = trimmed.slice(5).trim().toLowerCase();
        if (action === 'on') {
          perfEnable();
          pushExtra(sessionId, { type: 'sys', content: t('commands.perfEnabled') });
          return;
        }
        if (action === 'off') {
          perfDisable();
          pushExtra(sessionId, { type: 'sys', content: t('commands.perfDisabled') });
          return;
        }
        if (action === 'reset') {
          perfReset();
          pushExtra(sessionId, { type: 'sys', content: t('commands.perfReset') });
          return;
        }
        // Süreç RSS'i (Linux): Rust `/proc` taraması; desteklenmeyen platformda
        // null kalır, JS bellek dökümü yine raporlanır.
        let processMemory: ProcessMemoryReport | null = null;
        if (isTauri()) {
          try {
            const { invoke } = await import('@tauri-apps/api/core');
            processMemory = await invoke<ProcessMemoryReport>('memory_report');
          } catch {
            processMemory = null;
          }
        }
        for (const line of perfReportLines(t('commands.perfOff'), processMemory)) {
          pushExtra(sessionId, { type: 'sys', content: line });
        }
        return;
      }
      if (low === '/report') {
        // Gizlilik dostu tanılama: redakte edilmiş raporu panoya kopyalar
        // (ağa hiçbir şey gönderilmez; kullanıcı isterse yapıştırır).
        const ok = await copyText(buildDiagnosticReport());
        if (ok) {
          pushExtra(sessionId, {
            type: 'sys',
            content: t('commands.reportCopied', { count: listCrashReports().length }),
          });
        } else {
          pushExtra(sessionId, { type: 'err', content: t('commands.reportFailed') });
        }
        return;
      }
      if (low === '/log' || low.startsWith('/log ')) {
        // Faz 10: gözlemlenebilirlik — son kayıtlar (gizli değerler redakte).
        const nRaw = trimmed.slice(4).trim();
        const n = nRaw ? Math.min(Math.max(parseInt(nRaw, 10) || 30, 1), 100) : 30;
        const entries = recentLogs(n);
        if (entries.length === 0) {
          pushExtra(sessionId, { type: 'sys', content: t('commands.logEmpty') });
          return;
        }
        for (const e of entries) {
          const t = new Date(e.ts);
          const hh = `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}:${String(t.getSeconds()).padStart(2, '0')}`;
          const data = e.data !== undefined ? ` ${JSON.stringify(e.data).slice(0, 200)}` : '';
          pushExtra(sessionId, {
            type: e.level === 'error' ? 'err' : e.level === 'warn' ? 'warn' : 'sys',
            content: `[${hh}] ${e.level} ${e.event}${data}`,
          });
        }
        return;
      }
      if (low === '/update' || low.startsWith('/update ')) {
        const action = trimmed.slice(7).trim().toLowerCase();
        if (!action || action === 'check') {
          const info = await performUpdateCheck(sessionId);
          if (!info) return;
          const support = await updateSupport();
          if (!support.supported) {
            pushExtra(sessionId, {
              type: 'warn',
              content: t('update.unsupported', { kind: support.kind }),
            });
            pushExtra(sessionId, {
              type: 'sys',
              content: t('update.manualHint', { url: info.url }),
            });
          }
          // Güncelleme ekranı: sürüm notları + kurulum/seçenekler tek yüzeyde.
          // Otomatik kurulum desteklenmiyorsa da açılır (elle kurulum yolu).
          useUpdateStore.getState().show(info, support);
          return;
        }
        if (action === 'install') {
          const info = await performUpdateCheck(sessionId);
          if (!info) return;
          const support = await updateSupport();
          if (!support.supported) {
            pushExtra(sessionId, {
              type: 'warn',
              content: t('update.unsupported', { kind: support.kind }),
            });
            pushExtra(sessionId, {
              type: 'sys',
              content: t('update.manualHint', { url: info.url }),
            });
            return;
          }
          await runUpdateInstall(sessionId, info);
          return;
        }
        if (action === 'open') {
          const url = lastUpdateRef.current?.url ?? releasePageUrl();
          try {
            await openReleasePage(url);
            pushExtra(sessionId, { type: 'sys', content: t('update.open') });
          } catch {
            pushExtra(sessionId, {
              type: 'err',
              content: t('update.openFailed', { url }),
            });
          }
          return;
        }
        if (action === 'ignore') {
          const info = lastUpdateRef.current;
          if (!info) {
            pushExtra(sessionId, { type: 'sys', content: t('update.ignoreNone') });
            return;
          }
          useSettingsStore.getState().setIgnoredUpdateVersion(info.version);
          pushExtra(sessionId, {
            type: 'sys',
            content: t('update.ignored', { version: info.version }),
          });
          return;
        }
        pushExtra(sessionId, { type: 'sys', content: t('update.usage') });
        return;
      }
      if (low === '/note' || low.startsWith('/note ')) {
        // Faz 9 (P9.3): kalıcı proje notu — `.macrocode/context.md`.
        const ws = useWorkspaceStore.getState();
        const note = trimmed.slice(5).trim();
        if (!ws.root) {
          pushExtra(sessionId, { type: 'err', content: t('commands.workspaceMissing') });
          return;
        }
        if (!note) {
          pushExtra(sessionId, {
            type: 'sys',
            content: t('commands.noteUsage'),
          });
          return;
        }
        try {
          const line = await appendMemory(ws.root, note);
          clearRepoContextCache();
          pushExtra(sessionId, {
            type: 'sys',
            content: t('commands.noteSaved', { note: line.trim() }),
          });
        } catch (e) {
          pushExtra(sessionId, {
            type: 'err',
            content: t('commands.noteFailed', {
              message: e instanceof Error ? e.message : String(e),
            }).slice(0, 300),
          });
        }
        return;
      }
      if (low === '/context' || low.startsWith('/context ')) {
        // Faz 9 (P9.4): "agent ne biliyor?" — şeffaflık.
        const ws = useWorkspaceStore.getState();
        if (!ws.root) {
          pushExtra(sessionId, { type: 'err', content: t('commands.workspaceMissing') });
          return;
        }
        try {
          clearRepoContextCache();
          const ctx = await buildRepoContext(ws.root, {
            model:
              useSessionStore.getState().getActiveSession()?.model ||
              useSettingsStore.getState().currentModel,
            customModels: useSettingsStore.getState().customModels,
          });
          const lines: string[] = [
            t('commands.contextSummary', {
              count: ctx.fileCount,
              files: ctx.keyFiles.length ? ctx.keyFiles.join(', ') : t('common.none'),
            }),
            t('commands.contextHeads', { count: ctx.heads ?? 0 }),
          ];
          const map = ctx.text
            .split('\n')
            .filter((l) => l.startsWith('- '))
            .slice(0, 25);
          if (map.length) {
            lines.push(t('commands.contextMap'));
            lines.push(...map);
          }
          if (ctx.memory.trim()) {
            lines.push(t('commands.contextNotes', { count: ctx.memory.trim().split('\n').length }));
            lines.push(ctx.memory.trim().split('\n').slice(-5).join('\n'));
          }
          for (const l of lines) pushExtra(sessionId, { type: 'sys', content: l });
        } catch (e) {
          pushExtra(sessionId, {
            type: 'err',
            content: t('commands.contextFailed', {
              message: e instanceof Error ? e.message : String(e),
            }).slice(0, 300),
          });
        }
        return;
      }
      if (low === '/approval' || low.startsWith('/approval ')) {
        // Faz 8 L7: onay modu artık erişilebilir (tip vardı, UI yoktu).
        const ws = useWorkspaceStore.getState();
        const arg = trimmed.slice(9).trim().toLowerCase();
        const MODES: Record<string, ApprovalMode> = {
          manual: 'manual',
          'auto-read': 'auto-read',
          'auto-edit': 'auto-edit',
        };
        if (!arg) {
          const label =
            ws.approvalMode === 'manual'
              ? t('commands.approval.manual')
              : ws.approvalMode === 'auto-read'
                ? t('commands.approval.autoRead')
                : t('commands.approval.autoEdit');
          pushExtra(sessionId, {
            type: 'sys',
            content: t('commands.approvalCurrent', { mode: label }),
          });
          return;
        }
        const mode = MODES[arg];
        if (!mode) {
          pushExtra(sessionId, {
            type: 'err',
            content: t('commands.approvalInvalid'),
          });
          return;
        }
        useWorkspaceStore.getState().setApprovalMode(mode);
        if (mode === 'auto-edit') {
          pushExtra(sessionId, {
            type: 'warn',
            content: t('commands.approvalAutoEditWarn'),
          });
        }
        if (mode === 'auto-read') {
          pushExtra(sessionId, {
            type: 'warn',
            content: t('commands.approvalAutoReadWarn'),
          });
        }
        pushExtra(sessionId, {
          type: 'sys',
          content:
            t('commands.approvalSet', { mode }) +
            (ws.root ? '' : t('commands.approvalNoWorkspace')),
        });
        return;
      }
      if (low === '/root' || low.startsWith('/root ')) {
        // Klasör seçme altyapısı: diyaloğu / off / 1..5 / elle yol — tek yol.
        await runRootCommand(trimmed.slice(5).trim(), sessionId);
        return;
      }
      if (low === '/files' || low.startsWith('/files ')) {
        const ws = useWorkspaceStore.getState();
        if (!ws.root) {
          pushExtra(sessionId, { type: 'err', content: t('commands.workspaceMissing') });
          return;
        }
        try {
          if ('__TAURI_INTERNALS__' in window) {
            const { invoke } = await import('@tauri-apps/api/core');
            const entries = await invoke<Array<{ name: string; is_dir: boolean }>>('list_dir', {
              root: ws.root,
              path: '',
            });
            const names = entries.map((e) => (e.is_dir ? `${e.name}/` : e.name));
            pushExtra(sessionId, {
              type: 'sys',
              content: summarizeWorkspace(names, ws.label || ws.root),
            });
          } else {
            pushExtra(sessionId, { type: 'err', content: t('commands.filesTauriOnly') });
          }
        } catch (e) {
          pushExtra(sessionId, {
            type: 'err',
            content: t('commands.filesFailed', {
              message: e instanceof Error ? e.message : String(e),
            }).slice(0, 300),
          });
        }
        return;
      }
      if (low === '/apply' || low.startsWith('/apply ')) {
        const ws = useWorkspaceStore.getState();
        const id = trimmed.slice(6).trim();
        // Faz 1 G5: aktif run varsa aynı resolve yolundan devam et (tur kırılmaz).
        const activeRun = getActiveAgentRun(sessionId);
        const queued = pendingBySession[sessionId] ?? [];
        if (activeRun && queued.length > 0) {
          // M1: `all` = tümünü onayla; id'siz + TEK bekleyen = o tek onay;
          // id'siz + ÇOKLU = hata + liste (artık toplu onay sessizce olmaz).
          if (id && id !== 'all') {
            const matches = queued.filter((p) => p.id === id || p.id.startsWith(id));
            if (matches.length === 0) {
              pushExtra(sessionId, { type: 'err', content: t('commands.applyNotFound', { id }) });
              return;
            }
            if (matches.length > 1) {
              // M1: kısa/belirsiz önek birden fazla kartı sessizce onaylamasın.
              const list = matches.map((p) => `${p.id.slice(0, 8)} ${p.call.name}`).join(' · ');
              pushExtra(sessionId, {
                type: 'err',
                content: t('commands.applyNeedId', { list }),
              });
              return;
            }
            const decisions = matches.map((p) => ({ id: p.id, approved: true }));
            const resolvedIds = new Set(decisions.map((d) => d.id));
            dropPending(sessionId, resolvedIds);
            const err = await resolvePending(
              sessionId,
              decisions,
              (line) => pushExtra(sessionId, line),
              (next: ToolCall[]) =>
                setPending(
                  sessionId,
                  next.map((c) => ({ id: c.id, sessionId, call: c, createdAt: Date.now() })),
                ),
              (info) => reportRetry(sessionId, info),
            );
            if (err) pushExtra(sessionId, { type: 'err', content: err });
            return;
          }
          if (!id && queued.length > 1) {
            const list = queued.map((p) => `${p.id.slice(0, 8)} ${p.call.name}`).join(' · ');
            pushExtra(sessionId, {
              type: 'err',
              content: t('commands.applyNeedId', { list }),
            });
            return;
          }
          const decisions = queued.map((p) => ({ id: p.id, approved: true }));
          setPending(sessionId, []);
          const err = await resolvePending(
            sessionId,
            decisions,
            (line) => pushExtra(sessionId, line),
            (next: ToolCall[]) =>
              setPending(
                sessionId,
                next.map((c) => ({ id: c.id, sessionId, call: c, createdAt: Date.now() })),
              ),
            (info) => reportRetry(sessionId, info),
          );
          if (err) pushExtra(sessionId, { type: 'err', content: err });
          return;
        }
        if (!id) {
          // Aktif run yoksa: önce kalıcı onay kuyruğu, sonra bellek patch'ler.
          const approvals = await listApprovals(sessionId);
          const pend = listPending();
          if (approvals.length === 0 && pend.length === 0) {
            pushExtra(sessionId, { type: 'sys', content: t('commands.applyNone') });
          } else {
            const a = approvals.map((p) => `${p.id.slice(0, 8)} ${p.call.name}`).join(' · ');
            const b = pend.map((p) => `${p.id.slice(0, 8)} ${p.path}`).join(' · ');
            pushExtra(sessionId, {
              type: 'sys',
              content: t('commands.applyPending', { list: [a, b].filter(Boolean).join(' · ') }),
            });
          }
          return;
        }
        // Kısa id ile eşleştir (8 karakter).
        const pend = listPending();
        const full = pend.find((p) => p.id === id || p.id.startsWith(id))?.id ?? id;
        try {
          const msg = await applyPendingPatch(ws.root, full);
          pushExtra(sessionId, { type: 'sys', content: msg });
          await takeApproval(id);
        } catch (e) {
          pushExtra(sessionId, {
            type: 'err',
            content: t('commands.applyFailed', {
              message: e instanceof Error ? e.message : String(e),
            }).slice(0, 300),
          });
        }
        return;
      }
      if (low === '/undo' || low.startsWith('/undo ')) {
        const ws = useWorkspaceStore.getState();
        if (!ws.root) {
          pushExtra(sessionId, { type: 'err', content: t('commands.workspaceMissingRoot') });
          return;
        }
        const id = trimmed.slice(5).trim();
        try {
          const msg = await undoLastPatch(ws.root, id || undefined);
          pushExtra(sessionId, { type: 'sys', content: msg });
        } catch (e) {
          pushExtra(sessionId, {
            type: 'err',
            content: t('commands.undoFailed', {
              message: e instanceof Error ? e.message : String(e),
            }).slice(0, 300),
          });
        }
        return;
      }
      if (low === '/snapshot' || low.startsWith('/snapshot ')) {
        const ws = useWorkspaceStore.getState();
        if (!ws.root) {
          pushExtra(sessionId, { type: 'err', content: t('commands.workspaceMissingRoot') });
          return;
        }
        const label = trimmed.slice(9).trim();
        try {
          const snap = await createSnapshot(ws.root, label);
          pushExtra(sessionId, {
            type: 'sys',
            content: t('commands.snapshotCreated', {
              id: snap.id.slice(0, 12),
              n: snap.file_count,
              size: (snap.total_bytes / (1024 * 1024)).toFixed(2),
            }),
          });
        } catch (e) {
          pushExtra(sessionId, {
            type: 'err',
            content: t('commands.snapshotFailed', {
              message: e instanceof Error ? e.message : String(e),
            }).slice(0, 300),
          });
        }
        return;
      }
      if (low === '/snapshots' || low.startsWith('/snapshots ')) {
        const ws = useWorkspaceStore.getState();
        if (!ws.root) {
          pushExtra(sessionId, { type: 'err', content: t('commands.workspaceMissingRoot') });
          return;
        }
        try {
          const list = await listSnapshots(ws.root);
          pushExtra(sessionId, {
            type: 'sys',
            content: list.length
              ? list.map((s) => formatSnapshotLine(s)).join('\n')
              : t('commands.snapshotListEmpty'),
          });
        } catch (e) {
          pushExtra(sessionId, {
            type: 'err',
            content: t('commands.snapshotFailed', {
              message: e instanceof Error ? e.message : String(e),
            }).slice(0, 300),
          });
        }
        return;
      }
      if (low === '/restore' || low.startsWith('/restore ')) {
        const ws = useWorkspaceStore.getState();
        if (!ws.root) {
          pushExtra(sessionId, { type: 'err', content: t('commands.workspaceMissingRoot') });
          return;
        }
        const id = trimmed.slice(8).trim();
        if (!id) {
          pushExtra(sessionId, { type: 'warn', content: t('commands.restoreNeedId') });
          return;
        }
        const ok = await askConfirm({
          title: t('snapshot.restoreTitle'),
          message: t('snapshot.restoreMessage', { name: id, id }),
          confirmLabel: t('snapshot.restore'),
          cancelLabel: t('common.cancel'),
          danger: true,
          initialFocus: 'cancel',
        });
        if (!ok) return;
        try {
          const msg = await restoreSnapshot(ws.root, id);
          pushExtra(sessionId, { type: 'sys', content: msg });
          void useGitStore.getState().refresh(ws.root);
        } catch (e) {
          pushExtra(sessionId, {
            type: 'err',
            content: t('commands.restoreFailed', {
              message: e instanceof Error ? e.message : String(e),
            }).slice(0, 300),
          });
        }
        return;
      }
      if (low === '/snapshot-del' || low.startsWith('/snapshot-del ')) {
        const ws = useWorkspaceStore.getState();
        if (!ws.root) {
          pushExtra(sessionId, { type: 'err', content: t('commands.workspaceMissingRoot') });
          return;
        }
        const id = trimmed.slice(13).trim();
        if (!id) {
          pushExtra(sessionId, { type: 'warn', content: t('commands.restoreNeedId') });
          return;
        }
        try {
          pushExtra(sessionId, { type: 'sys', content: await deleteSnapshot(ws.root, id) });
        } catch (e) {
          pushExtra(sessionId, {
            type: 'err',
            content: t('commands.snapshotFailed', {
              message: e instanceof Error ? e.message : String(e),
            }).slice(0, 300),
          });
        }
        return;
      }
      // Faz 12: `@isim` ile çağrılan skill'lerin ev dizininden yüklenmesi.
      // Yükleme otomatik değildir — kullanıcı isterse `refresh` çalıştırır.
      // (Skill'ler globaldir: workspace seçili olmasa da yüklenir.)
      if (low === '/skill refresh') {
        try {
          const res = await reloadSkillsFromDisk();
          if (res.loaded === 0 && res.skipped === 0) {
            pushExtra(sessionId, {
              type: 'sys',
              content: t('commands.skillRefreshNone'),
            });
            return;
          }
          const skippedTail =
            res.skipped > 0 ? t('commands.skillRefreshSkipped', { count: res.skipped }) : '';
          pushExtra(sessionId, {
            type: 'sys',
            content:
              t('commands.skillRefreshDone', {
                count: res.loaded,
                list: res.names.join(', '),
              }) + skippedTail,
          });
        } catch (e) {
          pushExtra(sessionId, {
            type: 'err',
            content: t('commands.skillRefreshFailed', {
              message: e instanceof Error ? e.message : String(e),
            }).slice(0, 300),
          });
        }
        return;
      }
      if (low === '/skill' || low.startsWith('/skill ')) {
        const skills = listSkills();
        pushExtra(sessionId, {
          type: 'sys',
          content:
            skills.length === 0
              ? t('commands.skillNone')
              : t('commands.skillList', {
                  // Faz 12: kaynak etiketi (yerleşik / dosya) — şeffaflık.
                  list: skills
                    .map(
                      (s) =>
                        `${s.name} — ${s.description} [${
                          s.source === 'builtin'
                            ? t('commands.skillSourceBuiltin')
                            : t('commands.skillSourceFile')
                        }]`,
                    )
                    .join(' · '),
                }),
        });
        // Keşfedilebilirlik: yükleme komutu her listelemede hatırlatılır.
        pushExtra(sessionId, { type: 'sys', content: t('commands.skillHint') });
        return;
      }

      if (trimmed.startsWith('/')) {
        if (images.length > 0) {
          pushExtra(sessionId, { type: 'warn', content: t('commands.imagesIgnored') });
        }
        // `/permissions` — gevşetme (yetki genişletme) onay ister
        // (`isCommandPolicyLoosening`). Kademenin görsel kontrolü artık
        // yalnız Ayarlar → Gelişmiş'tedir.
        if (low === '/permissions' || low.startsWith('/permissions ')) {
          const parsed = parseCommandPolicyArg(trimmed.slice('/permissions'.length));
          const current = useSettingsStore.getState().commandPolicy;
          if (
            parsed.kind === 'set' &&
            isCommandPolicyLoosening(current, parsed.policy) &&
            !(await askConfirm({
              title: t('commandPolicy.loosen.title'),
              message: t('commandPolicy.loosen.message', {
                from: t(commandPolicyLabelKey(current)),
                to: t(commandPolicyLabelKey(parsed.policy)),
              }),
              confirmLabel: t('commandPolicy.loosen.confirm'),
              cancelLabel: t('common.cancel'),
              initialFocus: 'cancel',
            }))
          ) {
            pushExtra(sessionId, { type: 'sys', content: t('commands.permissionsCancelled') });
            return;
          }
        }
        // Git komutları: generic handleSlashCommand'dan önce (async + onay).
        if (trimmed === '/git' || trimmed.startsWith('/git ')) {
          const handled = await runGitCommand(trimmed, {
            root: useWorkspaceStore.getState().root,
            api: gitApi,
            push: (line) => pushExtra(sessionId, line),
            openPanel: () => useDockStore.getState().openAt('changes'),
            confirm: askConfirm,
          });
          if (handled) {
            // Panel kapalıyken de durum çubuğu rozeti güncel kalsın.
            void useGitStore.getState().refresh(useWorkspaceStore.getState().root);
            return;
          }
        }
        // Faz 10: JSON dışa aktarım/yedek görselleri data URL olarak taşımalı;
        // komut katmanı saf/senkron kalsın diye oturum burada çözülür.
        let hydratedForExport: Session | null = null;
        let useHydratedForExport = false;
        if (low === '/backup' || /^\/export\s+json$/.test(low)) {
          const active = useSessionStore.getState().getActiveSession();
          if (active) {
            try {
              hydratedForExport = await hydrateSessionImages(active);
            } catch {
              hydratedForExport = active;
            }
          }
          useHydratedForExport = true;
        }
        const ctx: CommandContext = {
          getSession: () =>
            useHydratedForExport
              ? hydratedForExport
              : useSessionStore.getState().getActiveSession(),
          provider: () =>
            useSessionStore.getState().getActiveSession()?.provider ??
            useSettingsStore.getState().currentProvider,
          model: () =>
            useSessionStore.getState().getActiveSession()?.model ||
            useSettingsStore.getState().currentModel,
          createSession: () => {
            useSessionStore.getState().createSession();
          },
          clearView: () => clearView(sessionId),
          resetSession: () => {
            const s = useSessionStore.getState().getActiveSession();
            if (s) {
              useSessionStore.getState().clearSession(s.id);
              // Faz 7: sıfırlamadan sonra eski özet kullanılmaz.
              clearMemo(s.id);
            }
            // Faz 3: giriş geçmişi de temizlenir (persist dahil).
            resetKeyHistory();
          },
          setProvider: (p: Provider) => {
            useSettingsStore.getState().setProvider(p);
            useSessionStore
              .getState()
              .updateSessionModel(sessionId, { provider: p, model: DEFAULT_MODELS[p] });
          },
          setModel: (m: string) => {
            const found = ALL_MODELS.find((entry) => entry.id === m);
            const settings = useSettingsStore.getState();
            if (found) {
              settings.setProvider(found.provider);
              settings.setModel(m);
              useSessionStore
                .getState()
                .updateSessionModel(sessionId, { provider: found.provider, model: m });
            } else {
              settings.setModel(m);
              useSessionStore.getState().updateSessionModel(sessionId, { model: m });
            }
          },
          setSystemPrompt: (t: string) => useSettingsStore.getState().setSystemPrompt(t),
          openSettings: () => setSettingsOpen(true),
          // Bölüm 7: mod komutları `handleSlashCommand` içinde yaşıyor;
          // store erişimi buradan enjekte edilir (komut katmanı saf kalır).
          agentMode: () =>
            useSessionStore.getState().sessions.find((s) => s.id === sessionId)?.agentMode ??
            'build',
          setAgentMode: (m: AgentMode) => useSessionStore.getState().setAgentMode(sessionId, m),
          pendingApprovals: () => pendingBySession[sessionId]?.length ?? 0,
          // `/permissions` — global komut kademesi (tüm oturumlar için tek ayar).
          commandPolicy: () => useSettingsStore.getState().commandPolicy,
          setCommandPolicy: (p) => {
            useSettingsStore.getState().setCommandPolicy(p);
            // Kullanıcı ne kabul ettiğini görsün: aynı kademe composer
            // rozetinde de anında yansır (store aboneliği).
          },
          customModels: () => useSettingsStore.getState().customModels,
          prices: () => useSettingsStore.getState().prices,
          providerHasKey: (p: Provider) => hasProviderKey(p, useSettingsStore.getState().apiKeys),
          // C1 — `/team` komutu: takım oturumdan okunur, yazma store üzerinden.
          team: () => useSessionStore.getState().sessions.find((s) => s.id === sessionId)?.team,
          setTeam: (next) => useSessionStore.getState().setSessionTeam(sessionId, next),
          providerForModel: (modelId: string) =>
            getModel(modelId, useSettingsStore.getState().customModels)?.provider ?? null,
        };
        const result = handleSlashCommand(trimmed, ctx);
        if (result.lines.length > 0) {
          // Faz 7: tek tek pushExtra — cap + ilk kırpma uyarısı tek yerde yaşar.
          for (const l of result.lines) pushExtra(sessionId, l);
        }
        if (result.exportText) {
          const isJson = (result.exportMime ?? '').includes('json');
          downloadFile(
            result.exportText,
            result.exportFilename ?? stampedFilename('macrocode-session', isJson ? 'json' : 'md'),
            result.exportMime ??
              (isJson ? 'application/json;charset=utf-8' : 'text/markdown;charset=utf-8'),
          );
        }
        // C1 — komut bir agent istemine dönüştüyse (`/team delegate …`)
        // normal gönderim yolundan geçir; komut satırı olarak basılmaz.
        if (result.sendText) {
          void handleSendRef.current?.(result.sendText);
        }
        return;
      }

      // Görsel capability kontrolü: vision'suz model + ek varsa erken hata.
      if (images.length > 0) {
        const active = useSessionStore.getState().getActiveSession();
        const modelId = active?.model || useSettingsStore.getState().currentModel;
        const caps = getCapabilitiesForModel(modelId, useSettingsStore.getState().customModels);
        if (caps && !caps.vision) {
          pushExtra(sessionId, {
            type: 'err',
            content: t('errors.visionUnsupported', { model: modelId }),
          });
          return;
        }
      }

      // Faz 10: görselleri bir kez diske yaz ve referans olarak ilet; retry
      // kapanışı da referans taşısın (data URL closure'da tutulmasın).
      const sendImages = images.length > 0 ? await refImagesAsync(images) : images;

      // Workspace seçiliyse agent yolu (Faz 1: duraklatılabilir run).
      const wsRoot = useWorkspaceStore.getState().root;
      if (wsRoot) {
        // Faz 12: `@isim` çağrılarından kayıtlı olmayanlara ipucu —
        // skill'ler diskten yüklenir (`/skill refresh`); yüklenmemişse
        // çağrı sessizce yutulur, kullanıcı nedenini görsün.
        const unknownSkills = unknownSkillTokens(trimmed);
        if (unknownSkills.length > 0) {
          pushExtra(sessionId, {
            type: 'warn',
            content: t('commands.skillUnknown', {
              list: unknownSkills.map((n) => `@${n}`).join(', '),
            }),
          });
        }
        const err = await sendAgent(
          trimmed,
          (line) => pushExtra(sessionId, line),
          sendImages,
          (pending: ToolCall[], agentId?: string) => mergePending(sessionId, pending, agentId),
          (info) => reportRetry(sessionId, info),
        );
        if (err)
          pushExtra(sessionId, {
            type: 'err',
            content: err,
            retry: () => handleSendRef.current?.(trimmed, sendImages),
          });
        return;
      }

      const err = await send(
        trimmed,
        sendImages,
        (fb) =>
          pushExtra(sessionId, { type: 'sys', content: t('agent.fallbackUsed', { model: fb }) }),
        (line) => pushExtra(sessionId, { type: 'sys', content: line }),
        (info) => reportRetry(sessionId, info),
      );
      if (err)
        pushExtra(sessionId, {
          type: 'err',
          content: err,
          retry: () => handleSendRef.current?.(trimmed, sendImages),
        });
    },
    [
      send,
      sendAgent,
      clearView,
      pushExtra,
      mergePending,
      setPending,
      dropPending,
      pendingBySession,
      resolvePending,
      runRootCommand,
      performUpdateCheck,
      runUpdateInstall,
      askConfirm,
      reportRetry,
      t,
    ],
  );
  handleSendRef.current = handleSend;

  useEffect(() => {
    if (bootedRef.current) return;
    bootedRef.current = true;
    /**
     * Boot başında aktif oturum — kullanıcı seçiminin referansı.
     *
     * Boot asenkron ilerler (ayar/katalog/DB) ve sonunda iki yazma yapar
     * (DB anlık görüntüsü + taze açılış oturumu). Kullanıcı bu arada
     * Sidebar'dan başka bir oturuma geçtiyse bu iki yazma seçimini ezerdi.
     * `bootOwnsSelection` ile seçim korunur.
     */
    const bootActiveId = useSessionStore.getState().activeSessionId;
    void (async () => {
      await useSettingsStore.getState().loadFromStore();
      // models.dev kataloğu: önbellekten anında yükle (ağ yok), bayatsa
      // arka planda yenile — fiyatlar otomatik dolar, metadata zenginleşir.
      useSettingsStore.getState().loadModelsDevCatalog();
      // Canlı model listeleri: önbellekten anında yükle; anahtarı olan
      // sağlayıcılar için bayatsa arka planda API'den yenile.
      useSettingsStore.getState().loadLiveCatalog();
      // Faz 5 (Harness): çevrimdışı / katalog yenileme kapalıyken dış servis
      // çağrısı yapılmaz (yalnızca yerel önbellek kullanılır).
      const bootSt = useSettingsStore.getState();
      const catalogOffline = bootSt.offlineMode || bootSt.disableCatalogRefresh;
      if (!catalogOffline) {
        void (async () => {
          const st = useSettingsStore.getState();
          if (!st.modelsDevCatalog || isStale(st.modelsDevCatalog)) {
            try {
              await st.refreshModelsDevCatalog();
            } catch {
              // Katalog kritik değil — hata sessizce geçer.
            }
          }
        })();
        void (async () => {
          try {
            await useSettingsStore.getState().refreshLiveCatalog();
          } catch {
            // API listesi kritik değil — mevcut katalog kullanılır.
          }
        })();
      }
      // Retansiyon: usage_events/audit_log tabloları hiç budanmıyordu.
      // Boot'ta bir kez, arka planda; açılışı bloklamaz (hata yutar).
      void sweepRetentionOnce();
      // Kalicilik onceligi: SQLite > localStorage (zustand persist).
      //
      // Kullanıcı boot sırasında henüz bir oturuma geçmediyse DB anlık
      // görüntüsünü uygulamak boot'un kendi yazmasıdır; bu aktif oturum
      // değişimi "kullanıcı seçti" sanılmamalı. Aksi halde DB aktif oturumu
      // localStorage'daki aktif kimlikten farklı olduğunda (ör. önceki
      // açılışta localStorage yazması gecikmişse) aşağıdaki taze açılış
      // oturumu atlanır ve uygulama her açılışta eski oturumu açar
      // ("oturum değişmiyor").
      let bootStillOwnsSelection = bootOwnsSelection(
        bootActiveId,
        useSessionStore.getState().activeSessionId,
      );
      try {
        const fromDb = await loadSessionsFromDb();
        // DB okuması beklenirken kullanıcı başka oturuma geçmiş olabilir.
        bootStillOwnsSelection = bootOwnsSelection(
          bootActiveId,
          useSessionStore.getState().activeSessionId,
        );
        if (fromDb && fromDb.sessions.length > 0) {
          // O7 düzeltmesi: SQLite > localStorage önceliği yalnızca DB "taze"
          // iken geçerli; localStorage'daki son debounced yazma DB
          // snapshot'ından YENİ ise (kapanış anındaki son fark) eski DB,
          // gövdeyi ezip yeni oturumları kaybetmemeli. En yeni `updatedAt`
          // ile karşılaştırılır; eşitlikte DB kazanır (asıl depo).
          const st = useSessionStore.getState();
          const dbFresh = Math.max(0, ...fromDb.sessions.map((s) => s.updatedAt ?? 0));
          const tlsFresh = Math.max(0, ...st.sessions.map((s) => s.updatedAt ?? 0));
          const currentActiveId = useSessionStore.getState().activeSessionId;
          // Kullanıcı boot sırasında bir oturuma geçtiyse DB anlık görüntüsü
          // onun seçimini ezmemeli. Seçtiği oturum DB'de yoksa (yalnız
          // localStorage'da kalmış) liste de ezilmez — sohbet kaybolmasın.
          if (
            shouldApplyDbSnapshot({
              bootActiveId,
              currentActiveId,
              dbSessionIds: fromDb.sessions.map((s) => s.id),
              dbFreshEnough: dbFresh >= tlsFresh,
            })
          ) {
            useSessionStore.setState({
              sessions: fromDb.sessions,
              activeSessionId: resolveBootActiveAfterDb(
                bootActiveId,
                currentActiveId,
                fromDb.activeSessionId,
              ),
            });
          }
        }
      } catch {
        // DB okunamazsa localStorage degeri kullanilir.
      }
      // Açılış: her seferinde taze, boş oturum açılır ve aktif yapılır.
      // Eski oturumlar silinmez — DB'de kalır, sidebar/geçmişten erişilir.
      // (Yeni oturum açık klasöre damgalanır; kök yoksa genel kovaya.)
      //
      // Ancak kullanıcı boot sırasında bir oturuma geçtiyse o seçim korunur:
      // aksi halde tıklanan oturum bir an görünüp taze boş sohbetle ezilirdi.
      // Karar DB anlık görüntüsünden ÖNCE alınan sahiplikle verilir; DB'nin
      // kendi yazdığı aktif oturum kullanıcı seçimi sayılmaz.
      try {
        if (bootStillOwnsSelection) {
          useSessionStore.getState().createBootSession();
        }
      } catch {
        // Açılış hatası boot'u durdurmaz; aşağıdaki "oturum yoksa aç" yedeği var.
      }
      // Faz 10 (P2-14): eski kayıtlardaki data URL görselleri diske taşıyıp
      // referansa çevir (bellek + DB). Yalnız o oturumun mesaj dizisi hâlâ
      // aynıysa değiştir (kullanıcı bu sırada yazmış olabilir). Hata boot'u
      // durdurmaz; görseller data URL olarak çalışmaya devam eder.
      try {
        for (const original of useSessionStore.getState().sessions) {
          if (!original.messages.some((m) => m.images?.some((v) => !isImageRef(v)))) continue;
          const migrated = await refSessionImages(original);
          if (migrated === original) continue;
          useSessionStore.setState((s) => ({
            sessions: s.sessions.map((sess) =>
              sess.id === original.id && sess.messages === original.messages ? migrated : sess,
            ),
          }));
        }
      } catch {
        // Migration başarısızsa oturumlar data URL ile çalışmaya devam eder.
      }
      // Faz 9 P9.0: boot sonrası DB senkronizasyonu.
      // Yazma yalnızca *state değişince* tetiklendiği için (debounce persister),
      // DB boş/eskiyse localStorage'daki oturumlar bir state değişikliği olana
      // kadar DB'ye hiç yazılmıyordu → "SQLite > localStorage" önceliği
      // uygulanmıyordu. Burada mevcut durum bir kez DB'ye yansıtılır.
      try {
        const st0 = useSessionStore.getState();
        await saveSessionsToDb(st0.sessions, st0.activeSessionId);
      } catch {
        // Yazma başarısızsa localStorage yedeği devrede.
      }
      // Eski `.macrocode/tool-outputs` artifact'lerini temp konumuna taşı.
      // Oturumlar DB'den yüklendikten sonra bilinen tüm workspace kökleri
      // taranır; hata boot'u durdurmaz ve okuma tarafında legacy fallback var.
      if (isTauri()) {
        try {
          const ws = useWorkspaceStore.getState();
          const roots = new Set<string>();
          if (ws.root) roots.add(ws.root);
          for (const entry of ws.recent) roots.add(entry.root);
          for (const session of useSessionStore.getState().sessions) {
            if (session.workspace) roots.add(session.workspace);
          }
          for (const root of roots) {
            void migrateLegacyToolOutputs(root).catch(() => {});
          }
        } catch {
          // Artifact migration kritik değil.
        }
      }
      // Faz 1 G3: bekleyen onayları geri yükle (K9 kalıcı).
      try {
        const restored = await restoreApprovals();
        if (restored.length > 0) {
          const grouped: Record<string, PendingApproval[]> = {};
          for (const p of restored) {
            grouped[p.sessionId] = [...(grouped[p.sessionId] ?? []), p];
          }
          setPendingBySession(grouped);
        }
      } catch {
        // Onay geri yükleme hatası boot'u durdurmaz.
      }
      // Faz 12 B.8: kayıtlı agent durumunu geri yükle → bekleyen iş kaldığı
      // yerden sürülebilir (eskiden "yeniden başlatılamadı" deniyordu).
      let resumedRuns = 0;
      try {
        resumedRuns = await restorePendingRuns(
          (sessionId, info) => reportRetry(sessionId, info),
          (sessionId, text) => pushExtra(sessionId, { type: 'warn', content: text }),
          (sessionId, pending, agentId) => mergePending(sessionId, pending, agentId),
        );
      } catch {
        // Geri yükleme hatası boot'u durdurmaz.
      }
      const st = useSessionStore.getState();
      let sess = st.getActiveSession();
      if (!sess) sess = st.createSession();
      // D1 — yarım kalan delegasyon dürüst bildirimi.
      //
      // Koşan worker/delegasyon yeniden başlatmada kurtarılmaz (bilinçli
      // karar: yarım yazma görevini tekrar koşturmak çakışma riskini geri
      // getirir). Kullanıcı bunu bilmezse "ajan devam etmiyor" sanıyordu.
      for (const s of useSessionStore.getState().sessions) {
        if (isDelegationRecoveryActive(s.id)) continue;
        const interrupted = findInterruptedDelegations(s.messages);
        if (interrupted.length === 0) continue;
        const summary = interrupted.map(describeInterrupted).join(' · ');
        pushExtra(s.id, {
          type: 'warn',
          content: t('team.interruptedDelegation', { count: interrupted.length, tasks: summary }),
        });
      }
      // A3 — yetim takım worktree'leri dürüst bildirimi (otomatik silme yok;
      // kullanıcı Takım panelinden inceler/atabilir). Boot'u durdurmaz.
      if (isTauri()) {
        void (async () => {
          try {
            const byRoot = new Map<string, string>();
            for (const s of useSessionStore.getState().sessions) {
              if (s.team?.isolation !== 'worktree' || !s.workspace) continue;
              if (!byRoot.has(s.workspace)) byRoot.set(s.workspace, s.id);
            }
            for (const [root, sessionId] of byRoot) {
              try {
                const entries = await gitApi.teamWorktreeList(root);
                const orphans = findOrphanTeamWorktrees(entries, []);
                if (orphans.length === 0) continue;
                pushExtra(sessionId, {
                  type: 'warn',
                  content: t('team.orphanWorktrees', {
                    count: orphans.length,
                    branches: orphans.map((o) => o.branch ?? '').join(', '),
                  }),
                });
              } catch {
                // Repo değil / git yok: bildirim atlanır.
              }
            }
          } catch {
            // Yetim taraması boot'u durdurmaz.
          }
        })();
      }
      // Güncelleme: açılışta günde en fazla bir kez, arka planda (boot'u durdurmaz).
      if (isTauri()) {
        const updState = useSettingsStore.getState();
        if (
          updState.autoUpdateCheck &&
          !updState.offlineMode &&
          shouldCheckNow(updState.lastUpdateCheck)
        ) {
          void (async () => {
            try {
              const info = await checkForUpdate();
              // Yalnızca başarılı kontrolde damga yazılır; ağ hatasında
              // sonraki açılışta yeniden denenir.
              useSettingsStore.getState().setLastUpdateCheck(Date.now());
              if (!info) return;
              const freshState = useSettingsStore.getState();
              if (!shouldNotify(info.version, freshState.ignoredUpdateVersion)) return;
              lastUpdateRef.current = info;
              const active = useSessionStore.getState().getActiveSession();
              if (active) {
                pushExtra(active.id, {
                  type: 'warn',
                  content: t('update.availableShort', { version: info.version }),
                });
              }
              // Ekranda uyarı kartı: sürüm notları + kurulum/seçenekler.
              // (Terminal satırı geçmiş kaydı olarak kalır.)
              useUpdateStore.getState().show(info, await updateSupport());
            } catch {
              // Ağ hatası boot'u etkilemez.
            }
          })();
        }
      }
      // Klasör seçme altyapısı (boot): persist edilmiş kök artık yoksa uyar —
      // otomatik silme yok (kullanıcı /root veya rozet ile karar verir).
      try {
        const wsBoot = useWorkspaceStore.getState();
        if (wsBoot.root) {
          const rootOk = await checkRootExists(wsBoot.root);
          if (!rootOk) {
            pushExtra(sess.id, {
              type: 'warn',
              content: t('commands.workspaceNotFound', { path: wsBoot.root }),
            });
          }
        }
      } catch {
        // Kontrol hatası boot'u durdurmaz.
      }
      // Boot tamamlandı — fresh olmasa da bayrağı kaldır (AgentManager
      // yükleniyor durumu dolu geçmişli açılışta sonsuz kalıyordu).
      setBooted(true);
      const fresh = st.sessions.length <= 1 && sess.messages.length === 0;
      if (!fresh) return;
      const id = sess.id;
      // Boot bilgisi artık durum çubuğunda (sağlayıcı noktası + model + token).
      // Boş oturumda karşılama ekranı gösterilir; ek satırla bozulmaz.
      if (resumedRuns > 0) {
        pushExtra(id, {
          type: 'sys',
          content: t('agent.runsRestored', { count: resumedRuns }),
        });
      }
      // Faz 7 A1: DB açılamadıysa sessizce düşme — kullanıcıya sebebiyle birlikte bildir.
      // (ACL `sql:allow-execute` eksikliği, bozuk migration vb. burada görünür olur.)
      const dbErr = sqlError();
      if (dbErr) {
        pushExtra(id, {
          type: 'warn',
          content: t('errors.dbUnavailable', { message: dbErr.slice(0, 160) }),
        });
      }
      setBooted(true);
    })();
  }, [mergePending, pushExtra, reportRetry, restorePendingRuns, t]);

  // Boot bitince splash'e haber ver: en az 3.5 sn dolduysa fade-out başlar.
  useEffect(() => {
    if (booted) markBootReady();
  }, [booted]);

  // Yazı boyutu ayarı -> CSS değişkeni (SettingsModal'dan canlı uygulanır).
  useEffect(() => {
    document.documentElement.style.setProperty('--font-size', `${fontSize}px`);
  }, [fontSize]);

  // Faz 0: ilk React mount zamanı (açılış ölçümü) — yalnız bir kez.
  useEffect(() => {
    perfMark('app:mounted');
  }, []);

  // `/perf` bellek dökümü extras kaynağı (ref üzerinden, render tetiklemez).
  const extrasForPerfRef = useRef(extrasBySession);
  extrasForPerfRef.current = extrasBySession;
  useEffect(() => {
    perfSetExtrasSource(() => extrasForPerfRef.current);
    return () => perfSetExtrasSource(null);
  }, []);

  // Dil ayarı -> modül geneli locale + <html lang> (React dışı çağıranlar için).
  useEffect(() => {
    setLocale(resolveLocale(language));
  }, [language]);

  // Görünüm tercihleri -> <html> nitelikleri (high-contrast.css bunları okur).
  useEffect(() => {
    document.documentElement.setAttribute('data-contrast', contrast);
  }, [contrast]);

  useEffect(() => {
    document.documentElement.setAttribute('data-uifont', uiFont);
  }, [uiFont]);

  // Meşguliyet → <html data-app-busy>: sonsuz arka plan animasyonları yalnız
  // akış/ajan çalışırken oynar; boşta statik kalarak sürekli kare üretmez.
  useEffect(() => {
    const root = document.documentElement;
    if (anyStreaming || anyAgentBusy || anyTeamBusy) root.setAttribute('data-app-busy', '');
    else root.removeAttribute('data-app-busy');
  }, [anyStreaming, anyAgentBusy, anyTeamBusy]);

  // Sohbet arka planı + hareket profili → <html> nitelikleri ve CSS değişkenleri.
  useEffect(() => {
    applyAppearance(document.documentElement, {
      chatBackground,
      chatBackgroundColor,
      chatBackgroundOpacity,
      chatBackgroundBlur,
      backgroundImage,
      motionLevel,
      messageAnimation,
    });
  }, [
    chatBackground,
    chatBackgroundColor,
    chatBackgroundOpacity,
    chatBackgroundBlur,
    backgroundImage,
    motionLevel,
    messageAnimation,
  ]);

  // SQLite yansitma (gecikmeli; streaming'de her token'da yazmaz).
  useEffect(() => {
    const persister = createSessionPersister(
      (sessions, activeId, options) => {
        // Kısmi yazma: yalnız kirlenen oturumlar (`options` verilmişse).
        void saveSessionsToDb(sessions, activeId, undefined, options).then((ok) => {
          // Faz 11 (P2-13): arşiv gövdesi DB'ye yazıldıktan sonra bellekten
          // düşür (stub'a çevir). Yazma başarısızsa gövde bellekte kalır →
          // veri kaybı yok; bir sonraki yazmada yeniden denenir.
          if (ok) useSessionStore.getState().dropArchivedBodies();
        });
      },
      800,
      { partial: true },
    );
    const unsub = useSessionStore.subscribe((s) => {
      persister.schedule(s.sessions, s.activeSessionId);
    });
    return () => {
      unsub();
      persister.flush();
    };
  }, []);

  // Silinen/arşivlenen session'ların extras/cleared/pending kayıtlarını temizle
  // (memory leak önlemi). Arşivlenen oturumun geçici terminal satırları da
  // bellekte kalmasın; geri yüklenince yeniden oluşur.
  useEffect(() => {
    const ids = new Set(sessionIds);
    const archived = new Set(archivedSessionIds);
    const keep = (id: string) => ids.has(id) && !archived.has(id);
    // Faz 7: silinen/arşivlenen oturumların compaction hafızası temizlenir.
    // Faz 11: türev önbelleği (insights) da arşivlenince serbest bırakılır.
    for (const id of prevSessionIdsRef.current) {
      if (!keep(id)) {
        clearMemo(id);
        dropSessionInsights(id);
      }
    }
    prevSessionIdsRef.current = ids;
    // Faz 7: extras cap sayaçları da yalnız yaşayan oturumlar için tutulur.
    for (const id of [...extrasCountRef.current.keys()]) {
      if (!keep(id)) {
        extrasCountRef.current.delete(id);
        extrasCappedRef.current.delete(id);
      }
    }
    // P0.2: silinen/arşivlenen oturumların tool kartı kimlikleri de bırakılmaz.
    for (const id of [...toolLineIdsRef.current.keys()]) {
      if (!keep(id)) toolLineIdsRef.current.delete(id);
    }
    setExtrasBySession((prev) => {
      const dead = Object.keys(prev).filter((k) => !keep(k));
      if (dead.length === 0) return prev;
      const next = { ...prev };
      for (const k of dead) delete next[k];
      return next;
    });
    setClearedBefore((prev) => {
      const dead = Object.keys(prev).filter((k) => !ids.has(k));
      if (dead.length === 0) return prev;
      const next = { ...prev };
      for (const k of dead) delete next[k];
      return next;
    });
    setPendingBySession((prev) => {
      const dead = Object.keys(prev).filter((k) => !keep(k));
      if (dead.length === 0) return prev;
      const next = { ...prev };
      for (const k of dead) delete next[k];
      return next;
    });
  }, [sessionIds, archivedSessionIds]);

  // JSON yedegini ice aktar: dogrula, id cakismasinda yeni id ver, sona al.
  const importBackupText = useCallback(
    async (text: string) => {
      let sess = useSessionStore.getState().getActiveSession();
      if (!sess) sess = useSessionStore.getState().createSession();
      const sessionId = sess.id;
      let imported;
      try {
        imported = parseSessionBackup(text);
      } catch (e) {
        pushExtra(sessionId, {
          type: 'err',
          content: t('commands.importFailed', {
            message: e instanceof Error ? e.message : String(e),
          }),
        });
        return;
      }
      const store = useSessionStore.getState();
      const existing = new Set(store.sessions.map((s) => s.id));
      // Faz 10: yedekteki data URL görseller diske yazılıp referansa çevrilir.
      const fresh = await Promise.all(
        imported.map(async (s) => {
          if (existing.has(s.id)) {
            const next = { ...s, id: createId(), updatedAt: Date.now() };
            existing.add(next.id);
            return refSessionImages(next);
          }
          existing.add(s.id);
          return refSessionImages(s);
        }),
      );
      const lastImported = fresh[fresh.length - 1];
      const scope = useWorkspaceStore.getState().root;
      useSessionStore.setState((s) => ({
        sessions: [...s.sessions, ...fresh],
        // Kapsam kararı: yalnız **açık klasörün** sohbeti aktif yapılır.
        // Kapsam dışı/arşivli yedek otomatik açılmaz — aksi halde kullanıcı
        // sidebar'da görünmeyen bir sohbette (gizli bağlamda) çalışmaya
        // başlardı. Bu sohbetler Oturum geçmişinden klasörüyle açılabilir.
        activeSessionId:
          lastImported && !isSessionArchived(lastImported) && isInScope(lastImported, scope)
            ? lastImported.id
            : s.activeSessionId,
      }));
      pushExtra(sessionId, {
        type: 'sys',
        content: t('commands.imported', { count: fresh.length }),
      });
      // Kapsam dışına düşen yedek varsa dürüst bildirim (veri gizlenmez).
      const outside = fresh.filter((s) => !isSessionArchived(s) && !isInScope(s, scope)).length;
      if (outside > 0) {
        pushExtra(useSessionStore.getState().activeSessionId ?? sessionId, {
          type: 'warn',
          content: t('commands.importedOtherScope', { count: outside }),
        });
      }
    },
    [pushExtra, t],
  );

  const exportActiveJson = useCallback(async () => {
    const sess = useSessionStore.getState().getActiveSession();
    if (!sess) return;
    if (sess.messages.length === 0) {
      pushExtra(sess.id, { type: 'warn', content: t('commands.backupEmpty') });
      return;
    }
    // Faz 10: yedeğe görseller data URL olarak yazılır (referans değil).
    let source = sess;
    try {
      source = await hydrateSessionImages(sess);
    } catch {
      source = sess;
    }
    downloadFile(
      buildSessionBackup(source),
      stampedFilename('macrocode-session', 'json'),
      'application/json;charset=utf-8',
    );
    pushExtra(sess.id, { type: 'sys', content: t('commands.jsonReady') });
  }, [pushExtra, t]);

  const importBackupFile = useCallback(
    (file: File) => {
      void file
        .text()
        .then((text) => importBackupText(text))
        .catch(() => {
          const sess =
            useSessionStore.getState().getActiveSession() ??
            useSessionStore.getState().createSession();
          pushExtra(sess.id, { type: 'err', content: t('commands.fileUnreadable') });
        });
    },
    [importBackupText, pushExtra, t],
  );

  // ── Faz 3: global oturum kısayolları ──────────────────────────────
  // Ctrl+N yeni oturum · Ctrl+Tab / Ctrl+Shift+Tab oturum gezinmesi.
  // Modifier'lı olduğu için IME'den bağımsız; modallar açıkken pasif.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (settingsOpen || statsOpen || snapshotsOpen || confirmReq !== null) return;
      // Güncelleme ekranı açıkken kısayollar pasif (store üzerinden okunur:
      // bu efekt modal durumu için yeniden kurulmak zorunda kalmasın).
      if (useUpdateStore.getState().phase !== 'idle') return;
      // IME bestesi sırasında kısayollar tetiklenmez (Faz 4).
      if (e.isComposing) return;
      // Shift+Tab mod döngüsü: ask → plan → build (Alt ile geriye).
      // `Ctrl+Shift+Tab` oturum gezinmesine aittir; burada yalnız modifiersız
      // Shift+Tab yakalanır. Streaming/bekleyen onay varken mod kilitlidir.
      // Kapsam: yalnız composer alanındayken — aksi halde Shift+Tab'ın normal
      // geriye odak gezintisi her yerde kırılıyor.
      const inComposer = e.target instanceof HTMLElement && e.target.closest('.inputbar-field');
      if (e.key === 'Tab' && e.shiftKey && !e.ctrlKey && !e.metaKey && inComposer) {
        const { activeSessionId, sessions, setAgentMode } = useSessionStore.getState();
        if (!activeSessionId) return;
        const activeSession = sessions.find((s) => s.id === activeSessionId);
        if (!activeSession) return;
        e.preventDefault();
        const pending = pendingBySession[activeSessionId]?.length ?? 0;
        if (pending > 0) {
          toast.info(t('commands.modeLocked'));
          return;
        }
        if (streaming) {
          toast.info(t('commands.modeUnavailable'));
          return;
        }
        const next = cycleAgentMode(activeSession.agentMode ?? 'build', e.altKey ? -1 : 1);
        setAgentMode(activeSessionId, next);
        toast.info(
          t('mode.switched', {
            mode: t(next === 'build' ? 'mode.build' : next === 'plan' ? 'mode.plan' : 'mode.ask'),
          }),
        );
        return;
      }
      const mod = e.ctrlKey || e.metaKey;
      if (!mod || e.altKey) return;
      // Ctrl/Cmd+, → ayarlar (masaüstü uygulamalarının alışılmış kısayolu).
      if (e.key === ',') {
        e.preventDefault();
        setSettingsOpen(true);
        return;
      }
      // Ctrl+C: metin seçiliyse kopyalamaya bırak; seçim yok ve akış
      // sürüyorsa iptal et (terminal davranışı — Faz 4).
      if (e.key.toLowerCase() === 'c' && !e.shiftKey) {
        if (window.getSelection()?.toString()) return;
        // Textarea/input içindeki seçim DOM Selection'da görünmez — kopyayı koru.
        const ae = document.activeElement;
        if (
          (ae instanceof HTMLTextAreaElement || ae instanceof HTMLInputElement) &&
          ae.selectionStart !== null &&
          ae.selectionEnd !== null &&
          ae.selectionStart !== ae.selectionEnd
        )
          return;
        if (!streaming) return;
        e.preventDefault();
        abort();
        return;
      }
      if (e.key === 'Tab') {
        // Faz 4 — çok-köklü gezinme: Sidebar artık TÜM workspace'leri
        // gruplar hâlinde gösterdiği için gezinme de o listeyi izler.
        // Sıra `groupSessionsByWorkspace` + `sessionsInGroupOrder` ile
        // Sidebar'ın gördüğü sıranın aynısıdır (aktif kapsam ilk, diğerleri
        // en yeni, genel kova sonda).
        const ws = useWorkspaceStore.getState();
        const st = useSessionStore.getState();
        // `Session.workspace` opsiyonel; gruplama `workspace: string` bekler →
        // kanonik kapsamla ('' = genel) haritalanır.
        const list = st.sessions.map((s) => ({ ...s, workspace: scopeOfSession(s) }));
        const target = nextSessionInGroupOrder(list, st.activeSessionId, ws.root, e.shiftKey);
        if (!target) return;
        e.preventDefault();
        // Oturumun kapsamı açık kapsamdan farklıysa sessizce o köke geç —
        // aksi halde klavye kullanıcısı gizli bir bağlamda çalışmaya başlardı.
        if (scopeOfSession(target) && !isInScope(target, ws.root)) {
          void openSessionAnywhereRef.current(target.id);
        } else {
          st.setActiveSession(target.id);
        }
        return;
      }
      if (e.key.toLowerCase() === 'n' && !e.shiftKey) {
        e.preventDefault();
        // Faz 4: Ctrl+N de köprüden geçer — açık kapsamda açar ve görünümü
        // sohbete çevirir (Agent Manager ekranındayken kısayol "hiçbir şey
        // olmadı" hissi vermesin).
        void newSessionBridgeRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [settingsOpen, statsOpen, snapshotsOpen, confirmReq, streaming, pendingBySession, abort, t]);

  // Composer dışına bırakılan dosya webview'de varsayılan açılışı tetiklemesin
  // (InputBar'ın kendi drop işleyicisi baloncuk sırasında önce çalışır).
  useEffect(() => {
    const prevent = (e: DragEvent) => e.preventDefault();
    window.addEventListener('dragover', prevent);
    window.addEventListener('drop', prevent);
    return () => {
      window.removeEventListener('dragover', prevent);
      window.removeEventListener('drop', prevent);
    };
  }, []);

  // Faz 2: memo'lu Sidebar'ın prop kimlikleri streaming sırasında
  // değişmesin (aksi halde memo anlamsız kalır).
  const openSettings = useCallback(() => setSettingsOpen(true), []);
  const openStats = useCallback(() => setStatsOpen(true), []);
  /**
   * Faz 7 (P0-E) — Titlebar/Rail'e giden satır içi closure'lar sabitlendi.
   *
   * `onOpenSnapshots={() => setSnapshotsOpen(true)}` gibi ifadeler her render'da
   * yeni kimlik üretiyordu; `memo`'lu bileşenlerde memo'yu anlamsız kılıyor ve
   * streaming sırasında (saniyede ~25 render) gereksiz commit'ler doğuruyordu.
   */
  const openSnapshots = useCallback(() => setSnapshotsOpen(true), []);
  const openContextTab = useCallback(() => useDockStore.getState().openAt('context'), []);
  const openTeamTab = useCallback(() => useDockStore.getState().openAt('team'), []);
  /**
   * Faz 4 — üstteki "Yeni oturum" düğmesi artık sonuç tabanlı köprüyü
   * kullanır: açık kapsamda açar (kapsam yoksa genel kovada), görünümü
   * sohbete çevirir. Kimlik sabit kalmalı (memo'lu Titlebar/Sidebar).
   */
  const newSessionBridge = useCallback(
    (scope?: string) => {
      void newSessionInWorkspace(scope);
    },
    [newSessionInWorkspace],
  );
  // Klavye efekti (Ctrl+N) ref üzerinden çağırır — effect her render'da
  // yeniden kurulmasın (deps'e kimlik eklersek her render'da listener sökülür).
  const newSessionBridgeRef = useRef(newSessionBridge);
  newSessionBridgeRef.current = newSessionBridge;
  /**
   * `/root` komutu: kimlik TÜM bileşen ömrü boyunca sabit kalır.
   *
   * `runRootCommand` `t`/`pushExtra` bağımlılıklarıyla yeniden üretilebiliyor;
   * onu doğrudan props'a koymak `Titlebar`/`Welcome` gibi memo'lu bileşenlerde
   * her dil/overtime değişiminde kimliği değiştirirdi. Ref üzerinden çağıran
   * sabit bir sarmalayıcı hem bunu hem de satır içi closure'ı ortadan kaldırır.
   */
  const rootCommandRef = useRef(runRootCommand);
  rootCommandRef.current = runRootCommand;
  const titlebarRootCommand = useCallback((arg: string) => void rootCommandRef.current(arg), []);
  const openHistory = useCallback(() => useDockStore.getState().toggleAt('history'), []);
  /**
   * Oturum seçimi (Sidebar / Oturum geçmişi) → Agent Manager ekranından
   * sohbete dön. Kimlik kararlı olmalı: memo'lu Sidebar'ın prop'u streaming
   * sırasında değişirse memo anlamsız kalır.
   */
  const showChatView = useCallback(() => setView('chat'), []);
  const sidebarClear = useCallback(() => {
    if (!activeId) return;
    // İkon tek tıkla görünümü temizlemesin — geri alınamaz algısı + kazara tıklama.
    void (async () => {
      const ok = await askConfirm({
        title: t('sidebar.confirmClearTitle'),
        message: t('sidebar.confirmClearMessage'),
        confirmLabel: t('sidebar.confirmClearOk'),
        cancelLabel: t('common.cancel'),
        initialFocus: 'cancel',
      });
      if (ok) clearView(activeId);
    })();
  }, [activeId, clearView, askConfirm, t]);
  const requestDelete = useCallback(
    (id: string, name: string) => {
      setConfirmReq({
        title: t('sidebar.confirmArchiveTitle'),
        message: t('sidebar.confirmArchiveMessage', { name }),
        confirmLabel: t('sidebar.confirmArchiveOk'),
        cancelLabel: t('common.cancel'),
        danger: true,
        // Silme gibi geri alınamaz işlemde odak güvenli tarafa.
        initialFocus: 'cancel',
        onConfirm: () => useSessionStore.getState().deleteSession(id),
      });
    },
    [t],
  );
  /**
   * Kalıcı silme isteği.
   *
   * Dolu oturumda geri alınamaz olduğu için onay sorulur; **boş** oturumda
   * (hiç mesajı yok) onay penceresi açılmaz — doğrudan silinir. Bir şeyleri
   * olan sohbetin arşivden kalıcı silinmesi Oturum geçmişi panelinden
   * yapılır (orada zaten onay vardır).
   */
  const requestPurge = useCallback(
    (id: string, name: string) => {
      const target = useSessionStore.getState().sessions.find((s) => s.id === id) ?? null;
      // Faz 11: arşiv stub'ında `messages` boştur; gerçek sayı saklanan alandan okunur.
      const isEmpty = !target || sessionMessageCountOf(target) === 0;
      if (isEmpty) {
        // Boş oturumda onay sorulmaz (kullanıcı isteği): sınırsız tek tık.
        useSessionStore.getState().purgeSession(id);
        showToast(t('sidebar.purgedToast'), 'ok');
        return;
      }
      setConfirmReq({
        title: t('sidebar.confirmPurgeTitle'),
        message: t('sidebar.confirmPurgeMessage', { name }),
        confirmLabel: t('sidebar.confirmPurgeOk'),
        cancelLabel: t('common.cancel'),
        danger: true,
        // Geri alınamaz işlemde odak güvenli tarafa.
        initialFocus: 'cancel',
        onConfirm: () => {
          useSessionStore.getState().purgeSession(id);
          showToast(t('sidebar.purgedToast'), 'ok');
        },
      });
    },
    [t],
  );
  /**
   * Rail → Görevler: sohbet içinde ayrı bir görev paneli yok; görev listesi
   * sağ dock'un Özet sekmesinde (`OverviewPanel` → `TasksSection`) yaşar.
   * Düğme o sekmeyi açar (kapalıysa açar, açıksa odağa getirir).
   */
  const railTasksClick = useCallback(() => {
    useDockStore.getState().openAt('overview');
  }, []);

  /**
   * Faz 3 — turn kartları için gerçek köprüler.
   * `onInspectChanges`: sağ dock'ta Changes (git) sekmesini açar.
   *
   * NOT: Snapshot şeridi kaldırıldığı için `onUndoPatch` / `onRestoreSnapshot`
   * Terminal'e aktarılmıyor. Geri alma yolları komutlardadır:
   * `/undo` (son yama) ve `/restore <id>` (snapshot). Snapshot'lar penceresi ve
   * Artifacts paneli ayrıca isteğe bağlı yol olarak durur.
   */
  const turnInspectChanges = useCallback(() => {
    useDockStore.getState().openAt('changes');
    const ws = useWorkspaceStore.getState();
    if (ws.root) void useGitStore.getState().refresh(ws.root);
  }, []);

  const turnRestoreSnapshot = useCallback(
    (id: string) => {
      const ws = useWorkspaceStore.getState();
      const sid = useSessionStore.getState().activeSessionId;
      if (!ws.root || !sid) return;
      void (async () => {
        const ok = await askConfirm({
          title: t('snapshot.restoreTitle'),
          message: t('snapshot.restoreMessage', { name: id, id }),
          confirmLabel: t('snapshot.restore'),
          cancelLabel: t('common.cancel'),
          danger: true,
          initialFocus: 'cancel',
        });
        if (!ok) return;
        try {
          const msg = await restoreSnapshot(ws.root, id);
          pushExtra(sid, { type: 'sys', content: msg });
          void useGitStore.getState().refresh(ws.root);
        } catch (e) {
          pushExtra(sid, {
            type: 'err',
            content: t('commands.restoreFailed', {
              message: e instanceof Error ? e.message : String(e),
            }).slice(0, 300),
          });
        }
      })();
    },
    [askConfirm, pushExtra, t],
  );
  return (
    <div className="app">
      <Titlebar
        sessionName={session?.name ?? 'macrocode'}
        onOpenSnapshots={openSnapshots}
        onRootCommand={titlebarRootCommand}
        // Sağ üstteki düğme Bağlam panelini açar (yeşil dişli artık rayda).
        onOpenContext={openContextTab}
        onNewSession={newSessionBridge}
      />
      <div className="shell">
        <Rail
          onOpenSettings={openSettings}
          onTasksClick={railTasksClick}
          view={view}
          onViewChange={setView}
        />
        <Sidebar
          onOpenSettings={openSettings}
          onOpenStats={openStats}
          onOpenHistory={openHistory}
          onClear={sidebarClear}
          onExportJson={exportActiveJson}
          onImportFile={importBackupFile}
          onRequestDelete={requestDelete}
          onRequestPurge={requestPurge}
          // Sidebar'dan oturum seçimi Agent Manager ekranında kalmasın:
          // seçim her zaman sohbet görünümüne döner.
          onSessionSelected={showChatView}
          // Proje satırı Titlebar ile aynı tek yoldan geçer (`/root`: doğrulama
          // + kapsam geçiş kilidi). Kimlik sabit, memo'lu Sidebar bozulmaz.
          onRootCommand={titlebarRootCommand}
          // Faz 4 — çok-köklü köprüler (Sidebar workspace grupları):
          // grup başlığı → sessiz kapsam geçişi, grup `+` → o kapsamda yeni
          // oturum, gruptaki satır → oturumu kendi kapsamına geçerek aç.
          // Kimlikler sabit (memo'lu Sidebar streaming'de render olmasın).
          onSwitchWorkspace={switchWorkspace}
          onNewSessionIn={newSessionInWorkspace}
          onOpenSession={openSessionAnywhere}
          // Faz 5: grup başlığındaki onay sayacı bundan türetilir.
          pendingBySession={pendingBySession}
        />
        <div className="main-col">
          {view === 'agents' ? (
            <Suspense fallback={null}>
              <AgentManager
                pendingBySession={pendingBySession}
                onOpenSession={(id) => {
                  useSessionStore.getState().setActiveSession(id);
                  setView('chat');
                }}
                onAbort={abortSession}
                onInspectArtifacts={(id) => {
                  useSessionStore.getState().setActiveSession(id);
                  useDockStore.getState().openAt('artifacts');
                }}
                onNewAgent={() => {
                  useSessionStore.getState().createSession();
                  setView('chat');
                }}
                loading={!booted}
              />
            </Suspense>
          ) : (
            <>
              <Terminal
                session={session}
                extras={activeId ? (extrasBySession[activeId] ?? []) : []}
                clearedBefore={activeId ? (clearedBefore[activeId] ?? null) : null}
                pending={activeId ? (pendingBySession[activeId] ?? []) : []}
                clockFormat={clockFormat}
                showTimestamps={showTimestamps}
                onApprove={(id) => {
                  if (activeId) void handleApprove(activeId, id);
                }}
                onReject={(id) => {
                  if (activeId) void handleReject(activeId, id);
                }}
                onApproveAll={() => {
                  if (activeId) void handleApprove(activeId);
                }}
                onRejectAll={() => {
                  if (activeId) void handleReject(activeId);
                }}
                onAlwaysAllow={(cmd) => {
                  if (activeId) handleAlwaysAllow(activeId, cmd);
                }}
                onRootCommand={titlebarRootCommand}
                onFocusInput={() => inputFocus.current?.()}
                searchEnabled={!settingsOpen && !statsOpen && !snapshotsOpen && confirmReq === null}
                onInspectChanges={turnInspectChanges}
              />
              <InputBar
                sessionId={activeId}
                onSend={(t, imgs) => void handleSend(t, imgs)}
                onAbort={abort}
                onClear={() => {
                  if (activeId) clearView(activeId);
                }}
                streaming={streaming}
                pendingCount={activeId ? (pendingBySession[activeId]?.length ?? 0) : 0}
                // Enter yalnız TEK bekleyende onaylar (InputBar'da sınırlandırılır);
                // Esc toplu reddetme — güvenli taraf (id'siz = tümü).
                onApprove={() => {
                  if (activeId) void handleApprove(activeId);
                }}
                onReject={() => {
                  if (activeId) void handleReject(activeId);
                }}
                focusRef={inputFocus}
                mode={session?.agentMode ?? 'build'}
                onModeChange={(m) => {
                  if (activeId) {
                    useSessionStore.getState().setAgentMode(activeId, m);
                  }
                }}
                onOpenSettings={openSettings}
                onOpenTeam={openTeamTab}
              />
            </>
          )}
        </div>
        {dockOpen && (
          <Suspense fallback={null}>
            <RightDock
              confirm={askConfirm}
              onRestoreSnapshot={turnRestoreSnapshot}
              onOpenSettings={openSettings}
              onOpenSessionInScope={openSessionAnywhere}
              // Geçmişten oturum açmak da Agent Manager ekranını kapatır.
              onSessionSelected={showChatView}
            />
          </Suspense>
        )}
      </div>
      {settingsOpen && (
        <Suspense fallback={null}>
          <SettingsModal open={settingsOpen} onClose={() => setSettingsOpen(false)} />
        </Suspense>
      )}
      {statsOpen && (
        <Suspense fallback={null}>
          <StatsScreen open={statsOpen} onClose={() => setStatsOpen(false)} />
        </Suspense>
      )}
      {snapshotsOpen && (
        <Suspense fallback={null}>
          <SnapshotsModal
            open={snapshotsOpen}
            root={wsRoot}
            onClose={() => setSnapshotsOpen(false)}
            onMessage={(text, kind) => {
              if (activeId) pushExtra(activeId, { type: kind ?? 'sys', content: text });
            }}
            confirm={askConfirm}
          />
        </Suspense>
      )}
      <UpdateNotice />
      <ConfirmDialog
        open={confirmReq !== null}
        title={confirmReq?.title ?? ''}
        message={confirmReq?.message ?? ''}
        confirmLabel={confirmReq?.confirmLabel ?? ''}
        cancelLabel={confirmReq?.cancelLabel ?? ''}
        danger={confirmReq?.danger}
        initialFocus={confirmReq?.initialFocus}
        onConfirm={() => {
          confirmReq?.onConfirm();
          setConfirmReq(null);
        }}
        onCancel={() => {
          confirmReq?.onCancel?.();
          setConfirmReq(null);
        }}
      />
      <ToastHost />
    </div>
  );
}
