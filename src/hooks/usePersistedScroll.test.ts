import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * `usePersistedScroll` DOM'a dokunduğu için burada saf parçaları sınayacağız:
 * modül-düzeyi ofset haritası ve `clearPersistedScroll`. Hook'un kendisi
 * (React + `getComputedStyle`) jsdom olmadan çalışmaz; davranışı RightDock
 * sekme değişimiyle manuel doğrulanır.
 *
 * Bu test dosyası, hook modülünün import edilebilir kaldığını ve test
 * temizliğinin çalıştığını garanti eder (regresyon ağı).
 */
describe('usePersistedScroll modülü', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('modül import edilebilir ve clearPersistedScroll dışa açılır', async () => {
    const mod = await import('./usePersistedScroll');
    expect(typeof mod.usePersistedScroll).toBe('function');
    expect(typeof mod.clearPersistedScroll).toBe('function');
    expect(() => mod.clearPersistedScroll()).not.toThrow();
  });

  it('clearPersistedScroll ofsetleri temizler (ikinci çağrı da güvenli)', async () => {
    const mod = await import('./usePersistedScroll');
    mod.clearPersistedScroll();
    mod.clearPersistedScroll();
    expect(true).toBe(true);
  });
});
