/**
 * Sağ dock yerleşimi — Çıktılar (Artifacts), Değişiklikler, Tarayıcı,
 * Terminal, Bağlam, Takım, Genel bakış ve Oturum geçmişi sekmeleri aynı
 * paneli paylaşır.
 *
 * Yalnızca görünüm tercihleri (open/width/tab) persist edilir; repo veya
 * oturum verisi burada tutulmaz.
 */
import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import type { TranslationKey } from '../lib/i18n';

export type DockTab =
  | 'artifacts'
  | 'changes'
  | 'browser'
  | 'terminal'
  | 'context'
  | 'team'
  | 'acp'
  | 'overview'
  | 'history';

/** Sekme sırası — sağ dock başlığındaki görünüm sırası. */
export const DOCK_TABS: readonly DockTab[] = [
  'artifacts',
  'changes',
  'browser',
  'terminal',
  'context',
  'team',
  'acp',
  'overview',
  'history',
];

/**
 * Eski kalıcı sekme değerini normalize eder.
 *
 * `git` sekmesi Faz 4'te `changes` oldu (aynı GitPanel). Bilinmeyen değerler
 * ilk sekmeye düşer — kayıt bozulsa da dock açılır.
 */
export function normalizeDockTab(value: unknown): DockTab {
  if (value === 'git') return 'changes';
  return DOCK_TABS.includes(value as DockTab) ? (value as DockTab) : 'artifacts';
}

/**
 * Sekme etiketleri — sekme şeridi, ayarlar (gizle/göster listesi) ve ray
 * aynı tabloyu kullanır. Sıra `DOCK_TABS` ile aynıdır (görünüm sırası).
 *
 * 7+ sekme tam etiketlerle en geniş dock'a (560px) bile sığmıyor. Şeritte
 * kısa etiket gösterilir; tam ad `title` ve `aria-label` ile korunur.
 */
export const DOCK_TAB_META: Record<
  DockTab,
  { labelKey: TranslationKey; shortKey: TranslationKey }
> = {
  artifacts: { labelKey: 'dock.tab.artifacts', shortKey: 'dock.tab.artifacts.short' },
  changes: { labelKey: 'dock.tab.changes', shortKey: 'dock.tab.changes.short' },
  browser: { labelKey: 'dock.tab.browser', shortKey: 'dock.tab.browser.short' },
  terminal: { labelKey: 'dock.tab.terminal', shortKey: 'dock.tab.terminal.short' },
  context: { labelKey: 'dock.tab.context', shortKey: 'dock.tab.context.short' },
  team: { labelKey: 'dock.tab.team', shortKey: 'dock.tab.team.short' },
  acp: { labelKey: 'dock.tab.acp', shortKey: 'dock.tab.acp.short' },
  overview: { labelKey: 'dock.tab.overview', shortKey: 'dock.tab.overview.short' },
  history: { labelKey: 'dock.tab.history', shortKey: 'dock.tab.history.short' },
};

/**
 * Ayarlardan kaydedilen "gizli sekmeler" değerini normalize eder.
 *
 * Bilinmeyen/eski değerler (ör. `git`) atılır, tekrarlar temizlenir. Sonuç
 * her zaman `DOCK_TABS` sırasındadır.
 */
export function normalizeHiddenDockTabs(value: unknown): DockTab[] {
  if (!Array.isArray(value)) return [];
  const wanted = new Set<DockTab>();
  for (const item of value) {
    const tab = normalizeDockTab(item);
    // Bilinmeyen değerler `artifacts`'a düşer — onları gizli sayma.
    if (DOCK_TABS.includes(item as DockTab)) wanted.add(tab);
    else if (item === 'git') wanted.add('changes');
  }
  return DOCK_TABS.filter((tab) => wanted.has(tab));
}

/** Gizli olmayan sekmeler (dock şeridi ve ray bu listeyi kullanır). */
export function visibleDockTabs(hidden: readonly DockTab[]): DockTab[] {
  return DOCK_TABS.filter((tab) => !hidden.includes(tab));
}

/**
 * Aktif sekmeyi görünür bir sekmeye çözer.
 *
 * Kullanıcı aktif sekmeyi ayarlardan gizlerse dock boş panel göstermemeli:
 * ilk görünür sekmeye düşer. Tüm sekmeler gizliyse giriş korunur (dock
 * "tümü gizli" bilgisini gösterir).
 */
export function resolveDockTab(tab: DockTab, hidden: readonly DockTab[]): DockTab {
  if (!hidden.includes(tab)) return tab;
  const first = visibleDockTabs(hidden)[0];
  return first ?? tab;
}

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
      tab: 'artifacts',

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
      /**
       * Faz 4: eski `git` sekmesi `changes` oldu. Persist edilmiş değer
       * doğrulanmadan yüklenirse dock boş panel açabilirdi.
       */
      merge: (persisted, current) => {
        const p = persisted as { open?: unknown; width?: unknown; tab?: unknown } | undefined;
        if (!p) return current;
        return {
          ...current,
          ...(typeof p.open === 'boolean' ? { open: p.open } : {}),
          ...(typeof p.width === 'number' ? { width: clampDockWidth(p.width) } : {}),
          tab: normalizeDockTab(p.tab),
        };
      },
    },
  ),
);
