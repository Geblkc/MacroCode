/**
 * Güncelleme bildirimi/yükleme ekranı durumu.
 *
 * Kalıcı değildir (persist yok): modal her açılışta taze başlar. Akış tek
 * yerden sürülür — açılış kontrolü, `/update` komutu ve Ayarlar → Hakkında
 * aynı modalı kullanır, böylece üç ayrı güncelleme arayüzü oluşmaz.
 *
 * Fazlar:
 *   idle → available → installing → restarting
 *                    ↘ error (yeniden dene → installing)
 */
import { create } from 'zustand';
import {
  downloadAndInstallUpdate,
  downloadPercent,
  type DownloadProgress,
  type UpdateInfo,
  type UpdateSupport,
} from '../lib/update';

export type UpdatePhase = 'idle' | 'available' | 'installing' | 'restarting' | 'error';

export interface UpdateProgress {
  /** 0-100; toplam boyut bilinmiyorsa -1 (belirsiz çubuk). */
  percent: number;
  downloaded: number;
  total: number;
}

export const EMPTY_PROGRESS: UpdateProgress = { percent: 0, downloaded: 0, total: 0 };

/** İndirme akışından dışarıya verilen olaylar (terminal satırı vb. için). */
export type UpdateInstallEvent =
  | {
      kind: 'started' | 'progress' | 'finished';
      percent: number;
      downloaded: number;
      total: number;
    }
  | { kind: 'relaunching' }
  | { kind: 'failed'; message: string };

export interface StartInstallOptions {
  onEvent?: (e: UpdateInstallEvent) => void;
  /** Test enjeksiyonu — varsayılan `downloadAndInstallUpdate`. */
  install?: (onProgress: (p: DownloadProgress) => void) => Promise<void>;
}

interface UpdateStore {
  phase: UpdatePhase;
  info: UpdateInfo | null;
  support: UpdateSupport | null;
  progress: UpdateProgress;
  error: string;

  /** Bildirimi açar. Kurulum sürerken çağrılırsa durumu bozmaz. */
  show: (info: UpdateInfo, support?: UpdateSupport | null) => void;
  /** Kullanıcı kapattı — yalnız `available` / `error` fazında etkilidir. */
  dismiss: () => void;
  /** İndir + kur + yeniden başlat; kurulum sürerken ikinci çağrı yok sayılır. */
  startInstall: (opts?: StartInstallOptions) => Promise<void>;
  /** Her şeyi sıfırla (testler ve oturum sonu). */
  reset: () => void;
}

export const useUpdateStore = create<UpdateStore>((set, get) => ({
  phase: 'idle',
  info: null,
  support: null,
  progress: EMPTY_PROGRESS,
  error: '',

  show: (info, support = null) => {
    const { phase } = get();
    // Kurulum sürerken gelen bildirim yükleme ekranını ezmemeli.
    if (phase === 'installing' || phase === 'restarting') return;
    set({ phase: 'available', info, support, progress: EMPTY_PROGRESS, error: '' });
  },

  dismiss: () => {
    const { phase } = get();
    if (phase === 'installing' || phase === 'restarting') return;
    set({ phase: 'idle', info: null, support: null, progress: EMPTY_PROGRESS, error: '' });
  },

  startInstall: async (opts) => {
    const { phase, info } = get();
    if (!info) return;
    if (phase === 'installing' || phase === 'restarting') return;

    set({ phase: 'installing', progress: EMPTY_PROGRESS, error: '' });
    const run = opts?.install ?? downloadAndInstallUpdate;
    try {
      await run((p) => {
        const percent = downloadPercent(p);
        const progress = { percent, downloaded: p.downloaded, total: p.total };
        set({ progress });
        if (p.phase === 'finished') set({ phase: 'restarting' });
        opts?.onEvent?.({ kind: p.phase, ...progress });
      });
      set({ phase: 'restarting' });
      opts?.onEvent?.({ kind: 'relaunching' });
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      set({ phase: 'error', error: message });
      opts?.onEvent?.({ kind: 'failed', message });
    }
  },

  reset: () =>
    set({
      phase: 'idle',
      info: null,
      support: null,
      progress: EMPTY_PROGRESS,
      error: '',
    }),
}));
