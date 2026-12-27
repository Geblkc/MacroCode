import { create } from 'zustand';
import type { Provider } from '../types';

/**
 * Faz 1 — takım worker'larının canlı durumu.
 *
 * Oturum verisinden ayrı tutulur (kalıcı değil): uygulama kapanınca uçan
 * worker'lar zaten sonlanır. `assistantId`, worker metninin yazıldığı mesajı
 * işaret eder; Terminal bu id'lerle mesaj bazlı "yazıyor" göstergesi çizer.
 */
export type TeamRunStatus = 'running' | 'done' | 'error' | 'aborted';
export type TeamRunPhase =
  'preparing' | 'thinking' | 'writing' | 'tool' | 'awaiting_approval' | 'finalizing';

export interface TeamRunTool {
  id: string;
  name: string;
  target?: string;
}

export interface TeamRun {
  runId: string;
  sessionId: string;
  agentId: string;
  agentName: string;
  provider: Provider;
  model: string;
  /** Worker metninin yazıldığı assistant mesajı. */
  assistantId: string;
  status: TeamRunStatus;
  phase: TeamRunPhase;
  tool?: TeamRunTool;
  steps: number;
  startedAt: number;
  updatedAt: number;
  error?: string;
  /** A3 — worktree modunda bu koşunun dalı (`macrocode/<run8>/<agentId>`). */
  branch?: string;
  /** A3 — worktree modunda izole çalışma kökü (mutlak yol). */
  worktreePath?: string;
}

export interface TeamRunPatch {
  phase?: TeamRunPhase;
  /** `null` mevcut aracı temizler. */
  tool?: TeamRunTool | null;
  steps?: number;
  error?: string;
  /** Handler yeni bir assistant mesajı açtıysa hedefi güncelle. */
  assistantId?: string;
  /** A3 — worktree dalı (açılışta yazılır). */
  branch?: string;
  /** A3 — worktree yolu (açılışta yazılır). */
  worktreePath?: string;
}

interface TeamActivityStore {
  runs: Record<string, TeamRun>;
  begin: (run: Omit<TeamRun, 'status' | 'phase' | 'startedAt' | 'updatedAt' | 'steps'>) => void;
  update: (runId: string, patch: TeamRunPatch) => void;
  end: (runId: string, status: Exclude<TeamRunStatus, 'running'>, error?: string) => void;
  /** Oturumun tüm worker'larını temizle (abort/oturum değişimi). */
  endForSession: (sessionId: string, status?: Exclude<TeamRunStatus, 'running'>) => void;
  /** Oturumun tamamlanmış worker kayıtlarını temizle (yeni tur başlarken). */
  pruneFinished: (sessionId: string) => void;
  endAll: () => void;
}

/**
 * Aynı oturumda birden çok worker olabildiği için anahtar **runId**'dir.
 * Eski bir worker'ın geç temizliği yeni bir run'ı silmez (runId eşleşmesi).
 */
export const useTeamActivityStore = create<TeamActivityStore>((set) => ({
  runs: {},

  begin: (run) =>
    set((state) => {
      const now = Date.now();
      return {
        runs: {
          ...state.runs,
          [run.runId]: {
            ...run,
            status: 'running',
            phase: 'preparing',
            steps: 0,
            startedAt: now,
            updatedAt: now,
          },
        },
      };
    }),

  update: (runId, patch) =>
    set((state) => {
      const current = state.runs[runId];
      if (!current) return state;
      const tool = patch.tool === undefined ? current.tool : (patch.tool ?? undefined);
      const phase = patch.phase ?? current.phase;
      const steps = patch.steps ?? current.steps;
      const error = patch.error ?? current.error;
      const assistantId = patch.assistantId ?? current.assistantId;
      const branch = patch.branch ?? current.branch;
      const worktreePath = patch.worktreePath ?? current.worktreePath;
      if (
        current.phase === phase &&
        current.tool === tool &&
        current.steps === steps &&
        current.error === error &&
        current.assistantId === assistantId &&
        current.branch === branch &&
        current.worktreePath === worktreePath
      ) {
        return state;
      }
      return {
        runs: {
          ...state.runs,
          [runId]: {
            ...current,
            phase,
            tool,
            steps,
            error,
            assistantId,
            branch,
            worktreePath,
            updatedAt: Date.now(),
          },
        },
      };
    }),

  end: (runId, status, error) =>
    set((state) => {
      const current = state.runs[runId];
      if (!current) return state;
      return {
        runs: {
          ...state.runs,
          [runId]: {
            ...current,
            status,
            phase: 'finalizing',
            ...(error ? { error } : {}),
            updatedAt: Date.now(),
          },
        },
      };
    }),

  endForSession: (sessionId, status = 'aborted') =>
    set((state) => {
      let changed = false;
      const runs: Record<string, TeamRun> = {};
      for (const [id, run] of Object.entries(state.runs)) {
        if (run.sessionId === sessionId && run.status === 'running') {
          runs[id] = { ...run, status, updatedAt: Date.now() };
          changed = true;
        } else {
          runs[id] = run;
        }
      }
      return changed ? { runs } : state;
    }),

  pruneFinished: (sessionId) =>
    set((state) => {
      let changed = false;
      const runs: Record<string, TeamRun> = {};
      for (const [id, run] of Object.entries(state.runs)) {
        if (run.sessionId === sessionId && run.status !== 'running') changed = true;
        else runs[id] = run;
      }
      return changed ? { runs } : state;
    }),

  endAll: () => set({ runs: {} }),
}));

/** Bir oturumun çalışan worker'ları (UI seçicisi). */
export function runningTeamRuns(runs: Record<string, TeamRun>, sessionId: string): TeamRun[] {
  return Object.values(runs)
    .filter((r) => r.sessionId === sessionId && r.status === 'running')
    .sort((a, b) => a.startedAt - b.startedAt);
}

/** Terminal'in mesaj bazlı akış göstergesi için çalışan worker mesaj id'leri. */
export function runningAssistantIds(runs: Record<string, TeamRun>, sessionId: string): Set<string> {
  const out = new Set<string>();
  for (const run of Object.values(runs)) {
    if (run.sessionId === sessionId && run.status === 'running') out.add(run.assistantId);
  }
  return out;
}
