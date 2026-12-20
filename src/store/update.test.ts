import { beforeEach, describe, expect, it } from 'vitest';
import { EMPTY_PROGRESS, useUpdateStore, type UpdateInstallEvent } from './update';
import type { DownloadProgress, UpdateInfo, UpdateSupport } from '../lib/update';

const INFO: UpdateInfo = {
  version: '2.0.0',
  currentVersion: '1.4.1',
  date: '2026-01-02T10:00:00Z',
  notes: '- yenilik',
  url: 'https://github.com/Geblkc/MacroCode/releases/tag/v2.0.0',
  assets: [],
  source: 'updater',
};

const SUPPORTED: UpdateSupport = { supported: true, kind: 'appimage' };
const UNSUPPORTED: UpdateSupport = { supported: false, kind: 'package' };

/** İndirme akışını taklit eden sahte kurulum. */
function fakeInstall(steps: DownloadProgress[], failWith?: string) {
  return async (onProgress: (p: DownloadProgress) => void) => {
    for (const step of steps) onProgress(step);
    if (failWith) throw new Error(failWith);
  };
}

beforeEach(() => {
  useUpdateStore.getState().reset();
});

describe('show / dismiss — bildirim görünürlüğü', () => {
  it('show modalı açar ve bilgiyi taşır', () => {
    useUpdateStore.getState().show(INFO, SUPPORTED);
    const st = useUpdateStore.getState();
    expect(st.phase).toBe('available');
    expect(st.info).toEqual(INFO);
    expect(st.support).toEqual(SUPPORTED);
    expect(st.progress).toEqual(EMPTY_PROGRESS);
  });

  it('support verilmezse null kalır (otomatik kurulum varsayılanı engellenmez)', () => {
    useUpdateStore.getState().show(INFO);
    expect(useUpdateStore.getState().support).toBeNull();
  });

  it('dismiss modalı kapatır ve durumu temizler', () => {
    useUpdateStore.getState().show(INFO, SUPPORTED);
    useUpdateStore.getState().dismiss();
    const st = useUpdateStore.getState();
    expect(st.phase).toBe('idle');
    expect(st.info).toBeNull();
    expect(st.error).toBe('');
  });

  it('yeni bildirim önceki hatayı ve ilerlemeyi sıfırlar', () => {
    useUpdateStore.getState().show(INFO, SUPPORTED);
    useUpdateStore.setState({
      phase: 'error',
      error: 'ağ hatası',
      progress: { percent: 40, downloaded: 4, total: 10 },
    });
    useUpdateStore.getState().show(INFO, SUPPORTED);
    const st = useUpdateStore.getState();
    expect(st.phase).toBe('available');
    expect(st.error).toBe('');
    expect(st.progress).toEqual(EMPTY_PROGRESS);
  });
});

describe('startInstall — kurulum akışı', () => {
  it('ilerlemeyi yüzdeye çevirip yükleme ekranını sürer', async () => {
    useUpdateStore.getState().show(INFO, SUPPORTED);
    await useUpdateStore.getState().startInstall({
      install: fakeInstall([
        { phase: 'started', downloaded: 0, total: 100 },
        { phase: 'progress', downloaded: 50, total: 100 },
        { phase: 'finished', downloaded: 100, total: 100 },
      ]),
    });
    const st = useUpdateStore.getState();
    expect(st.phase).toBe('restarting');
    expect(st.progress.percent).toBe(100);
  });

  it('toplam boyut bilinmiyorsa yüzde -1 kalır (belirsiz ilerleme)', async () => {
    useUpdateStore.getState().show(INFO, SUPPORTED);
    await useUpdateStore.getState().startInstall({
      install: fakeInstall([{ phase: 'progress', downloaded: 32, total: 0 }]),
    });
    expect(useUpdateStore.getState().progress.percent).toBe(-1);
  });

  it('hata fazına geçer ve mesajı saklar', async () => {
    useUpdateStore.getState().show(INFO, SUPPORTED);
    await useUpdateStore.getState().startInstall({
      install: fakeInstall([{ phase: 'started', downloaded: 0, total: 100 }], 'imza doğrulanamadı'),
    });
    const st = useUpdateStore.getState();
    expect(st.phase).toBe('error');
    expect(st.error).toBe('imza doğrulanamadı');
    // Bilgi korunur: ekranda sürüm bilgisi ve "yeniden dene" gösterilir.
    expect(st.info).toEqual(INFO);
  });

  it('olaylar dışarıya sırayla bildirilir', async () => {
    const seen: UpdateInstallEvent['kind'][] = [];
    useUpdateStore.getState().show(INFO, SUPPORTED);
    await useUpdateStore.getState().startInstall({
      install: fakeInstall([
        { phase: 'started', downloaded: 0, total: 10 },
        { phase: 'progress', downloaded: 5, total: 10 },
        { phase: 'finished', downloaded: 10, total: 10 },
      ]),
      onEvent: (e) => seen.push(e.kind),
    });
    expect(seen).toEqual(['started', 'progress', 'finished', 'relaunching']);
  });

  it('hata olayı mesajla birlikte bildirilir', async () => {
    let message = '';
    useUpdateStore.getState().show(INFO, SUPPORTED);
    await useUpdateStore.getState().startInstall({
      install: fakeInstall([], 'disk dolu'),
      onEvent: (e) => {
        if (e.kind === 'failed') message = e.message;
      },
    });
    expect(message).toBe('disk dolu');
  });

  it('info yokken kurulum başlamaz', async () => {
    await useUpdateStore.getState().startInstall({ install: fakeInstall([]) });
    expect(useUpdateStore.getState().phase).toBe('idle');
  });

  it('kurulum sürerken ikinci startInstall yok sayılır', async () => {
    useUpdateStore.getState().show(INFO, SUPPORTED);
    let runs = 0;
    const install = async (onProgress: (p: DownloadProgress) => void) => {
      runs += 1;
      onProgress({ phase: 'started', downloaded: 0, total: 10 });
      await new Promise((r) => setTimeout(r, 5));
    };
    const first = useUpdateStore.getState().startInstall({ install });
    // Aynı anda ikinci çağrı: ilk akış hâlâ `installing` fazında.
    await useUpdateStore.getState().startInstall({ install });
    await first;
    expect(runs).toBe(1);
  });
});

describe('kurulum sürerken modal kapanmaz', () => {
  it('dismiss installing/restarting fazında yok sayılır', async () => {
    useUpdateStore.getState().show(INFO, SUPPORTED);
    const pending = useUpdateStore.getState().startInstall({
      install: async (onProgress) => {
        onProgress({ phase: 'started', downloaded: 0, total: 10 });
        await new Promise((r) => setTimeout(r, 5));
      },
    });
    useUpdateStore.getState().dismiss();
    expect(useUpdateStore.getState().phase).toBe('installing');
    await pending;

    useUpdateStore.getState().dismiss();
    expect(useUpdateStore.getState().phase).toBe('restarting');
  });

  it('kurulum sürerken gelen yeni bildirim yükleme ekranını ezmez', async () => {
    useUpdateStore.getState().show(INFO, SUPPORTED);
    const pending = useUpdateStore.getState().startInstall({
      install: async (onProgress) => {
        onProgress({ phase: 'started', downloaded: 0, total: 10 });
        await new Promise((r) => setTimeout(r, 5));
      },
    });
    useUpdateStore.getState().show({ ...INFO, version: '3.0.0' }, UNSUPPORTED);
    expect(useUpdateStore.getState().info?.version).toBe('2.0.0');
    expect(useUpdateStore.getState().phase).toBe('installing');
    await pending;
  });

  it('hata fazında dismiss çalışır (kullanıcı ekranı kapatabilir)', async () => {
    useUpdateStore.getState().show(INFO, SUPPORTED);
    await useUpdateStore.getState().startInstall({ install: fakeInstall([], 'hata') });
    expect(useUpdateStore.getState().phase).toBe('error');
    useUpdateStore.getState().dismiss();
    expect(useUpdateStore.getState().phase).toBe('idle');
  });
});

describe('reset', () => {
  it('tüm alanları başlangıç durumuna döndürür', () => {
    useUpdateStore.getState().show(INFO, UNSUPPORTED);
    useUpdateStore.setState({ phase: 'error', error: 'x' });
    useUpdateStore.getState().reset();
    const st = useUpdateStore.getState();
    expect(st.phase).toBe('idle');
    expect(st.info).toBeNull();
    expect(st.support).toBeNull();
    expect(st.error).toBe('');
    expect(st.progress).toEqual(EMPTY_PROGRESS);
  });
});
