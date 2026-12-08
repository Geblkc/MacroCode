import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { collectOptions, getAllUsageEvents } from '../lib/stats';
import type { UsageEvent } from '../types';

/** Aralık ön ayarları (gün). */
export const STATS_RANGES = [7, 30, 90] as const;
export type StatsRange = (typeof STATS_RANGES)[number];

const isRange = (v: unknown): v is StatsRange =>
  typeof v === 'number' && (STATS_RANGES as readonly number[]).includes(v);

export interface StatsStore {
  /** Seçili aralık (gün) — primitive, persist güvenli. */
  range: StatsRange;
  setRange: (range: StatsRange) => void;

  /** Sağlayıcı filtresi ('' = tümü). */
  provider: string;
  setProvider: (provider: string) => void;

  /** Model filtresi ('' = tümü). */
  model: string;
  setModel: (model: string) => void;

  /** Ham olay listesi (aralık dışı da dahil; filtre tüketicide uygulanır). */
  events: UsageEvent[];
  /** Filtre listeleri için tüm veride görülen kimlikler. */
  options: { providers: string[]; models: string[] };

  loading: boolean;
  error: string | null;
  /** En az bir kez başarıyla yüklendi mi (boş durum metni için). */
  loaded: boolean;

  loadStats: () => Promise<void>;
  refreshStats: () => Promise<void>;
}

/**
 * Kullanım istatistikleri store'u.
 *
 * Yalnız **filtre tercihleri** persist edilir (hepsi primitive). Olaylar her
 * açılışta SQLite'tan okunur; aralık/sağlayıcı/model filtreleri istemci
 * tarafında uygulanır — filtre değişimi disk okuması yapmaz.
 */
export const useStatsStore = create<StatsStore>()(
  persist(
    (set, get) => ({
      range: 30,
      setRange: (range) => set({ range: isRange(range) ? range : 30 }),

      provider: '',
      setProvider: (provider) => set({ provider, model: '' }),

      model: '',
      setModel: (model) => set({ model }),

      events: [],
      options: { providers: [], models: [] },

      loading: false,
      error: null,
      loaded: false,

      loadStats: async () => {
        set({ loading: true, error: null });
        try {
          const events = await getAllUsageEvents();
          set({
            events,
            options: collectOptions(events),
            loading: false,
            loaded: true,
          });
        } catch (error) {
          console.error('Failed to load stats:', error);
          set({
            loading: false,
            loaded: true,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      },

      refreshStats: () => get().loadStats(),
    }),
    {
      name: 'macrocode-stats',
      storage: createJSONStorage(() => localStorage),
      // v2: `filters.{startDate,endDate}` (Date → ISO string) ve kullanılmayan
      // `budgetLimit` kaldırıldı; yalnız primitive tercihler saklanır.
      version: 2,
      migrate: (persisted, version) => {
        const next: Record<string, unknown> = {};
        if (version < 2) {
          // Eski kayıttaki aralık, başlangıç tarihi farkından kurtarılır.
          const old = persisted as { filters?: { startDate?: unknown } } | undefined;
          const start = old?.filters?.startDate;
          if (typeof start === 'string' || typeof start === 'number') {
            const ms = new Date(start).getTime();
            if (Number.isFinite(ms)) {
              const days = Math.round((Date.now() - ms) / 86_400_000);
              next.range = STATS_RANGES.reduce((best, r) =>
                Math.abs(r - days) < Math.abs(best - days) ? r : best,
              );
            }
          }
        } else if (isRange((persisted as { range?: unknown } | undefined)?.range)) {
          next.range = (persisted as { range: StatsRange }).range;
        }
        return next;
      },
      partialize: (s) => ({
        range: s.range,
        provider: s.provider,
        model: s.model,
      }),
      // Bozuk/eski yükleme şeması store'u kilitlemesin.
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<StatsStore>;
        return {
          ...current,
          range: isRange(p.range) ? p.range : current.range,
          provider: typeof p.provider === 'string' ? p.provider : current.provider,
          model: typeof p.model === 'string' ? p.model : current.model,
        };
      },
    },
  ),
);
