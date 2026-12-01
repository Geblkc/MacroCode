/**
 * Sağ dock yerleşimi — Git, Bağlam (Context) ve Oturum geçmişi sekmeleri
 * aynı paneli paylaşır.
 *
 * Yalnızca görünüm tercihleri (open/width/tab) persist edilir; repo veya
 * oturum verisi burada tutulmaz.
 */
import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';

export type DockTab = 'git' | 'context' | 'history';

export const DOCK_MIN_WIDTH = 280;
export const DOCK_MAX_WIDTH = 560;
/** Prototip kabuk ölçüsü (design/UI.html: --dock-w 372px). */
export const DOCK_DEFAULT_WIDTH = 372;

export function clampDockWidth(px: number): number {
  if (!Number.isFinite(px)) return DOCK_DEFAULT_WIDTH;
  return Math.min(DOCK_MAX_WIDTH, Math.max(DOCK_MIN_WIDTH, Math.round(px)));
}

interface DockStore {
  open: boolean;
  width: number;
  tab: DockTab;

  setOpen: (v: boolean) => void;
  toggle: () => void;
  /** Belirtilen sekmeyi açar; zaten o sekme açıksa kapatır. */
  toggleAt: (tab: DockTab) => void;
  /** Belirtilen sekmeyi açar (kapatmaz). */
  openAt: (tab: DockTab) => void;
  setWidth: (px: number) => void;
  setTab: (tab: DockTab) => void;
}

const noopStorage = {
  getItem: (_name: string): string | null => null,
  setItem: (_name: string, _value: string): void => {},
  removeItem: (_name: string): void => {},
};

/**
 * Eski sürümde açık/genişlik bilgisi `macrocode-git` altında tutuluyordu.
 * Dock anahtarı yoksa oradan devral (tek seferlik, zararsız geçiş).
 */
function legacyLayout(): { open?: boolean; width?: number } {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem('macrocode-git') : null;
    if (!raw) return {};
    const parsed = JSON.parse(raw) as { state?: { open?: unknown; width?: unknown } };
    const st = parsed.state;
    if (!st) return {};
    return {
      ...(typeof st.open === 'boolean' ? { open: st.open } : {}),
      ...(typeof st.width === 'number' ? { width: clampDockWidth(st.width) } : {}),
    };
  } catch {
    return {};
  }
}

const legacy = legacyLayout();

export const useDockStore = create<DockStore>()(
  persist(
    (set) => ({
      open: legacy.open ?? false,
      width: legacy.width ?? DOCK_DEFAULT_WIDTH,
      tab: 'git',

      setOpen: (open) => set({ open }),
      toggle: () => set((s) => ({ open: !s.open })),
      toggleAt: (tab) =>
        set((s) => (s.open && s.tab === tab ? { open: false } : { open: true, tab })),
      openAt: (tab) => set({ open: true, tab }),
      setWidth: (px) => set({ width: clampDockWidth(px) }),
      setTab: (tab) => set({ tab }),
    }),
    {
      name: 'macrocode-dock',
      storage: createJSONStorage(() =>
        typeof localStorage !== 'undefined' ? localStorage : noopStorage,
      ),
      partialize: (s) => ({ open: s.open, width: s.width, tab: s.tab }),
    },
  ),
);
