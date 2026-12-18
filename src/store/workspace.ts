import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import type { ApprovalMode } from '../lib/engine/types';
import { labelOfRoot, normalizeRoot } from '../lib/workspace';
import { normalizeScope, scopeKey } from '../lib/workspaceScope';

/**
 * Workspace store — kök, görünen ad, onay modu, son klasörler ve
 * **kapsam başına durum**.
 *
 * Kapsam kararları (bkz. docs/WORKSPACE-SCOPE-PLAN.md):
 *  - `activeByScope`: her klasörün son aktif oturumu hatırlanır; klasör
 *    değiştirip geri dönünce kullanıcı kaldığı sohbete döner.
 *  - `approvalModeByScope`: onay modu **her alan için ayrıdır** (karar 2).
 *    A klasöründe açılan `auto-edit`, B klasörüne sessizce taşınmaz —
 *    yanlış klasörde onaysız yazma riski kapanır.
 *
 * `approvalMode` alanı **korunur** (mevcut çağrı yerleri `ws.approvalMode`
 * okuyor) ama **türetilmiş**tir: tek doğruluk kaynağı `approvalModeByScope`
 * ve güncel `root`'tur (`deriveApprovalMode`). Her mutasyon yolunda yeniden
 * hesaplanır → alan hiçbir zaman kayıtla çelişmez.
 */

/** Recents kaydı — yalnızca yol + görünen ad; anahtar/secret taşımaz. */
export type WorkspaceRecentEntry = { root: string; label: string };

/** Kapsam kimliğiyle saklanan değerler (`''` = klasörsüz/genel kova). */
export type ScopeMap<T> = Record<string, T>;

interface WorkspaceStore {
  root: string;
  label: string;
  /** Aktif kapsamın onay modu — **türetilmiş**; doğrudan yazılmaz. */
  approvalMode: ApprovalMode;
  /** Son kullanılan klasörler (en yeni başta, max RECENT_MAX; secret içermez). */
  recent: WorkspaceRecentEntry[];
  /** Kapsam → son aktif oturum kimliği. */
  activeByScope: ScopeMap<string>;
  /** Kapsam → onay modu (karar 2: her alan özel). */
  approvalModeByScope: ScopeMap<ApprovalMode>;
  /** Kök/ad değişimi; recents + kapsam onay modu tek yoldan güncellenir. */
  switchWorkspace: (root: string, label: string) => void;
  /** `switchWorkspace` takma adı (mevcut çağrı yerleri için korunur). */
  setWorkspace: (root: string, label: string) => void;
  clearWorkspace: () => void;
  setApprovalMode: (m: ApprovalMode) => void;
  /** Kapsamın son aktif oturumunu hatırla (session store çağırır). */
  rememberActive: (scope: string, sessionId: string) => void;
  /** Oturum herhangi bir kapsamda hatırlanıyorsa unut (silinince). */
  forgetSession: (sessionId: string) => void;
  /** Recents'ten tek öğe siler ("kaldır" satırı). */
  removeRecent: (root: string) => void;
  removeRecentAll: () => void;
}

/** Recents tavanı — Titlebar dropdown'unda hep 5 öğe gösterilir. */
export const RECENT_MAX = 5;

/** Onay modu kaydı yoksa kullanılan güvenli varsayılan. */
export const DEFAULT_APPROVAL_MODE: ApprovalMode = 'manual';

/** Recents saf güncelleme: aynı root başa taşınır, tavan kırpılır. */
export function pushRecent(list: WorkspaceRecentEntry[], root: string): WorkspaceRecentEntry[] {
  const rest = list.filter((e) => e.root !== root);
  return [{ root, label: labelOfRoot(root) }, ...rest].slice(0, RECENT_MAX);
}

/**
 * Kapsam → mod kaydına tek yazım (SAF).
 *
 * Anahtar `scopeKey` ile üretilir → `'/p/a/'` ile `'/p/a'` aynı kaydı paylaşır;
 * Windows sürücü yollarında harf farkı ikinci kayıt açmaz. Varsayılan
 * (`manual`) kayda **yazılmaz** → persist yalnız varsayılandan sapanları tutar.
 */
export function withScopeMode(
  map: ScopeMap<ApprovalMode>,
  scope: string,
  mode: ApprovalMode,
): ScopeMap<ApprovalMode> {
  const key = scopeKey(normalizeScope(scope));
  if (mode === DEFAULT_APPROVAL_MODE) {
    if (!(key in map)) return map;
    const next = { ...map };
    delete next[key];
    return next;
  }
  if (map[key] === mode) return map;
  return { ...map, [key]: mode };
}

/**
 * Aktif kapsamın onay modu (SAF). Kayıt yoksa `manual` — güvenli varsayılan.
 * `approvalMode` alanının tek üretim noktası.
 */
export function deriveApprovalMode(map: ScopeMap<ApprovalMode>, root: string): ApprovalMode {
  return map[scopeKey(normalizeScope(root))] ?? DEFAULT_APPROVAL_MODE;
}

/**
 * Kök/ad değişiminden doğan durum parçası (SAF — test edilebilir).
 *
 * `switchWorkspace` ve `setWorkspace` aynı yolu kullanır; onay modu yeni
 * kapsamdan türetilir (kapsamın önceki modu varsa geri gelir).
 */
export function applyWorkspaceSwitch(
  state: Pick<WorkspaceStore, 'recent' | 'approvalModeByScope'>,
  root: string,
  label: string,
): Pick<WorkspaceStore, 'root' | 'label' | 'recent' | 'approvalMode' | 'approvalModeByScope'> {
  // Kök kanonikleştirilir: `'/p/a/'`, `'/p/a'` ve `'C:\p\a'` tek biçime
  // iner → recents'te mükerrer kayıt oluşmaz ve kapsam anahtarı tektir.
  // (`App.applyRoot` zaten normalize geçiriyor; bu savunma amaçlı.)
  const scope = normalizeRoot(root);
  const approvalModeByScope = withScopeMode(
    state.approvalModeByScope ?? {},
    scope,
    deriveApprovalMode(state.approvalModeByScope ?? {}, scope),
  );
  return {
    root: scope,
    label,
    recent: pushRecent(state.recent ?? [], scope),
    approvalModeByScope,
    approvalMode: deriveApprovalMode(approvalModeByScope, scope),
  };
}

/** Persist'ten gelen mod kaydını temizler (bozuk değerler atılır). */
function sanitizeModeMap(raw: unknown): ScopeMap<ApprovalMode> {
  const out: ScopeMap<ApprovalMode> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (v === 'manual' || v === 'auto-read' || v === 'auto-edit') out[k] = v;
  }
  return out;
}

/** Persist'ten gelen aktif-oturum kaydını temizler (yalnız string değerler). */
function sanitizeActiveMap(raw: unknown): ScopeMap<string> {
  const out: ScopeMap<string> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'string' && v) out[k] = v;
  }
  return out;
}

const noopStorage = {
  getItem: (_name: string): string | null => null,
  setItem: (_name: string, _value: string): void => {},
  removeItem: (_name: string): void => {},
};

export const useWorkspaceStore = create<WorkspaceStore>()(
  persist(
    (set) => ({
      root: '',
      label: '',
      approvalMode: DEFAULT_APPROVAL_MODE,
      recent: [],
      activeByScope: {},
      approvalModeByScope: {},

      switchWorkspace: (root, label) => set((s) => applyWorkspaceSwitch(s, root, label)),

      // Mevcut çağrı yerleri (`App.applyRoot`) bu adı kullanıyor.
      setWorkspace: (root, label) => set((s) => applyWorkspaceSwitch(s, root, label)),

      clearWorkspace: () =>
        set((s) => ({
          // `/root off`: genel kovaya dönülür. Hatırlanan kapsam kayıtları
          // (mod + aktif oturum) KORUNUR — klasöre geri dönülünce yerinde olur.
          root: '',
          label: '',
          approvalMode: deriveApprovalMode(s.approvalModeByScope ?? {}, ''),
        })),

      setApprovalMode: (m) =>
        set((s) => {
          const approvalModeByScope = withScopeMode(s.approvalModeByScope ?? {}, s.root, m);
          return {
            approvalModeByScope,
            approvalMode: deriveApprovalMode(approvalModeByScope, s.root),
          };
        }),

      rememberActive: (scope, sessionId) =>
        set((s) => {
          // Genel kova (`''`) da hatırlanır: klasöre dönüşte son kullanılan
          // genel oturum açılsın (anahtar boş dizeyle saklanır).
          const key = scopeKey(normalizeScope(scope));
          if (!sessionId) return s;
          if (s.activeByScope?.[key] === sessionId) return s;
          return { activeByScope: { ...(s.activeByScope ?? {}), [key]: sessionId } };
        }),

      forgetSession: (sessionId) =>
        set((s) => {
          const map = s.activeByScope ?? {};
          const keys = Object.keys(map).filter((k) => map[k] === sessionId);
          if (keys.length === 0) return s;
          const next = { ...map };
          for (const k of keys) delete next[k];
          return { activeByScope: next };
        }),

      removeRecent: (root) =>
        set((s) => ({ recent: (s.recent ?? []).filter((e) => e.root !== root) })),

      removeRecentAll: () => set({ recent: [] }),
    }),
    {
      name: 'macrocode-workspace',
      storage: createJSONStorage(() =>
        typeof localStorage !== 'undefined' ? localStorage : noopStorage,
      ),
      /**
       * Rehydrate doğrulaması: diskten gelen kayıt eski sürümden/elle
       * düzenlemeden bozuk olabilir. Kapsam kayıtları temizlenir ve
       * `approvalMode` **kayıttan değil** kapsam haritasından türetilir.
       */
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<WorkspaceStore>;
        const approvalModeByScope = sanitizeModeMap(p.approvalModeByScope);
        const root = typeof p.root === 'string' ? p.root : current.root;
        return {
          ...current,
          root,
          label: typeof p.label === 'string' ? p.label : current.label,
          recent: Array.isArray(p.recent) ? p.recent : current.recent,
          activeByScope: sanitizeActiveMap(p.activeByScope),
          approvalModeByScope,
          approvalMode: deriveApprovalMode(approvalModeByScope, root),
        };
      },
    },
  ),
);
