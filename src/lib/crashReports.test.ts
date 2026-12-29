import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CRASH_REPORT_STORAGE_KEY,
  MAX_CRASH_REPORTS,
  buildDiagnosticReport,
  captureCrashReport,
  clearCrashReports,
  formatCrashReport,
  getLastCrashReport,
  installGlobalErrorReporting,
  listCrashReports,
  scrubPaths,
} from './crashReports';
import { clearLogs, logInfo } from './logger';

function mockStorage(): { store: Map<string, string> } {
  const store = new Map<string, string>();
  const storage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, String(v)),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() {
      return store.size;
    },
  };
  (globalThis as unknown as { localStorage: Storage }).localStorage = storage as unknown as Storage;
  return { store };
}

const originalLocalStorage = (globalThis as unknown as { localStorage?: Storage }).localStorage;

beforeEach(() => {
  mockStorage();
  clearCrashReports();
  clearLogs();
});

afterEach(() => {
  clearCrashReports();
  if (originalLocalStorage === undefined) {
    delete (globalThis as unknown as { localStorage?: Storage }).localStorage;
  } else {
    (globalThis as unknown as { localStorage?: Storage }).localStorage = originalLocalStorage;
  }
});

describe('çökme/hata raporları (gizlilik dostu, yerel)', () => {
  it('ana dizin yollarını kullanıcı adından arındırır', () => {
    expect(scrubPaths('/home/alice/project/src/a.ts')).toBe('~/project/src/a.ts');
    expect(scrubPaths('/Users/bob/work/x.ts:12:3')).toBe('~/work/x.ts:12:3');
    expect(scrubPaths('C:\\Users\\carol\\proj\\a.ts')).toBe('~\\proj\\a.ts');
    expect(scrubPaths('relative/path.ts')).toBe('relative/path.ts');
  });

  it('rapor mesaj/yığın/bağlamdaki API anahtarlarını ve kullanıcı yollarını redakte eder', () => {
    logInfo('agent.turn', { apiKey: 'sk-log-secret-123456', nested: { token: 'tok-123456' } });
    const error = new Error('request failed with sk-abcdefghijklmnop at /home/alice/repo');
    error.stack = 'Error: boom\n    at /home/alice/repo/src/a.ts:1:1';
    const report = captureCrashReport(error, {
      source: 'render',
      componentStack: '\n    at App (/home/alice/repo/src/App.tsx:10)',
      context: { apiKey: 'sk-context-secret-123456', path: '/Users/bob/repo/a.ts' },
    });
    expect(report).not.toBeNull();
    const text = formatCrashReport(report!);
    expect(text).not.toContain('sk-abcdefghijklmnop');
    expect(text).not.toContain('alice');
    expect(text).not.toContain('bob');
    expect(text).not.toContain('sk-log-secret-123456');
    expect(text).not.toContain('tok-123456');
    expect(text).not.toContain('sk-context-secret-123456');
    expect(text).toContain('«redakte»');
    expect(text).toContain('~/repo');
    expect(report!.context?.apiKey).toBe('«redakte»');
    expect(report!.source).toBe('render');
    // Rapor gerçekten yerelde tutulur.
    const raw = globalThis.localStorage.getItem(CRASH_REPORT_STORAGE_KEY);
    expect(raw).toContain(report!.id);
    expect(raw).not.toContain('sk-context-secret-123456');
  });

  it('son 20 raporu tutar, en yeni önce döner ve temizlenebilir', () => {
    for (let i = 0; i < MAX_CRASH_REPORTS + 5; i++) {
      captureCrashReport(new Error(`boom-${i}`), { source: 'unhandled' });
    }
    const reports = listCrashReports();
    expect(reports).toHaveLength(MAX_CRASH_REPORTS);
    expect(reports.some((r) => r.message === 'boom-0')).toBe(false);
    expect(reports.some((r) => r.message === `boom-${MAX_CRASH_REPORTS + 4}`)).toBe(true);
    expect(getLastCrashReport()?.message).toBe(`boom-${MAX_CRASH_REPORTS + 4}`);
    clearCrashReports();
    expect(listCrashReports()).toHaveLength(0);
    expect(globalThis.localStorage.getItem(CRASH_REPORT_STORAGE_KEY)).toBeNull();
  });

  it('aynı milisaniyedeki raporlarda da en yeni ilk sırada döner', () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_750_000_000_000);
    try {
      for (let i = 0; i < 5; i++) {
        captureCrashReport(new Error(`aynı-ms-${i}`), { source: 'unhandled' });
      }
      const reports = listCrashReports();
      expect(reports.map((r) => r.message)).toEqual([
        'aynı-ms-4',
        'aynı-ms-3',
        'aynı-ms-2',
        'aynı-ms-1',
        'aynı-ms-0',
      ]);
      expect(getLastCrashReport()?.message).toBe('aynı-ms-4');
    } finally {
      now.mockRestore();
    }
  });

  it('Error olmayan değerleri de güvenle raporlar', () => {
    const stringReport = captureCrashReport('düz metin hata', { source: 'manual' });
    expect(stringReport?.message).toBe('düz metin hata');
    const objectReport = captureCrashReport(
      { reason: 'x', apiKey: 'sk-object-secret-123456' },
      { source: 'manual' },
    );
    expect(objectReport).not.toBeNull();
    expect(formatCrashReport(objectReport!)).not.toContain('sk-object-secret-123456');
  });

  it('tanılama metni sürüm, kayıtlı rapor sayısı ve güncel logları içerir', () => {
    logInfo('sample.event', { ok: true });
    captureCrashReport(new Error('render boom'), { source: 'render' });
    const text = buildDiagnosticReport();
    expect(text).toContain('MacroCode diagnostic report');
    expect(text).toContain('Saved error reports: 1');
    expect(text).toContain('render boom');
    expect(text).toContain('sample.event');
    expect(text).toContain('local only');
  });

  it('global error/unhandledrejection dinleyicilerini kurar, kaydeder ve kaldırır', () => {
    type Handler = (event: Event) => void;
    const listeners = new Map<string, Set<Handler>>();
    const target = {
      addEventListener: (type: string, handler: Handler) => {
        const set = listeners.get(type) ?? new Set<Handler>();
        set.add(handler);
        listeners.set(type, set);
      },
      removeEventListener: (type: string, handler: Handler) => {
        listeners.get(type)?.delete(handler);
      },
    } as unknown as Pick<Window, 'addEventListener' | 'removeEventListener'>;
    const uninstall = installGlobalErrorReporting(target);
    expect(listeners.get('error')?.size).toBe(1);
    expect(listeners.get('unhandledrejection')?.size).toBe(1);

    const fire = (type: string, event: unknown) => {
      for (const handler of [...(listeners.get(type) ?? [])]) handler(event as Event);
    };
    fire('error', {
      error: new Error('window boom /home/alice/app'),
      message: 'window boom /home/alice/app',
      filename: '/home/alice/app/main.tsx',
      lineno: 10,
      colno: 2,
    });
    // Aynı hata kısa süre içinde tekrar gelirse tek kayıt (fırtına koruması).
    fire('error', {
      error: new Error('window boom /home/alice/app'),
      message: 'window boom /home/alice/app',
    });
    fire('unhandledrejection', { reason: new Error('promise boom') });

    const reports = listCrashReports();
    expect(reports).toHaveLength(2);
    const unhandled = reports.find((r) => r.source === 'unhandled');
    expect(unhandled?.message).toContain('window boom');
    expect(unhandled?.context?.filename).toContain('~/app');
    expect(JSON.stringify(unhandled)).not.toContain('alice');
    expect(
      reports.some((r) => r.source === 'unhandled-rejection' && r.message === 'promise boom'),
    ).toBe(true);

    uninstall();
    expect(listeners.get('error')?.size).toBe(0);
    expect(listeners.get('unhandledrejection')?.size).toBe(0);
  });
});
