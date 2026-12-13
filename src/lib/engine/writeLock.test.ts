import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  acquireWriteLock,
  cancelWriteLocksForSession,
  fileWriteScope,
  getWriteLockStatuses,
  resetWriteLocks,
  scopesConflict,
  subscribeWriteLocks,
  summarizeWriteLocks,
  writeLockScope,
  WriteLockAbortedError,
  WriteLockTimeoutError,
} from './writeLock';

const owner = (id: string) => ({ agentId: id, agentName: id.toUpperCase(), sessionId: 's1' });

describe('writeLockScope', () => {
  it('kök yolunu normalize eder, boşu tek varsayılana indirir', () => {
    expect(writeLockScope('/p/root/')).toBe('/p/root');
    expect(writeLockScope('C:\\proj\\x\\')).toBe('C:/proj/x');
    expect(writeLockScope('')).toBe('workspace:default');
    expect(writeLockScope(undefined)).toBe('workspace:default');
  });
});

describe('Faz 2 — çalışma alanı yazma kilidi', () => {
  beforeEach(() => {
    resetWriteLocks();
  });
  afterEach(() => {
    resetWriteLocks();
    vi.useRealTimers();
  });

  it('boş kilidi hemen verir ve durumu yayınlar', async () => {
    const events: number[] = [];
    const unsub = subscribeWriteLocks(() => events.push(1));
    const lease = await acquireWriteLock('/p', owner('lead'));
    expect(lease.waitedMs).toBe(0);
    const status = getWriteLockStatuses();
    expect(status).toHaveLength(1);
    expect(status[0].owner?.agentId).toBe('lead');
    expect(status[0].waiting).toEqual([]);
    lease.release();
    expect(getWriteLockStatuses()).toEqual([]);
    expect(events.length).toBeGreaterThan(1);
    unsub();
  });

  it('aynı kökte FIFO sıralar, farklı kökleri etkilemez', async () => {
    const first = await acquireWriteLock('/p', owner('lead'));
    const order: string[] = [];
    const second = acquireWriteLock('/p', owner('reviewer')).then((l) => {
      order.push('reviewer');
      return l;
    });
    const third = acquireWriteLock('/p', owner('writer')).then((l) => {
      order.push('writer');
      return l;
    });
    const other = await acquireWriteLock('/other', owner('solo'));
    expect(other.waitedMs).toBe(0);

    expect(
      getWriteLockStatuses()
        .find((s) => s.scope === '/p')
        ?.waiting.map((w) => w.agentId),
    ).toEqual(['reviewer', 'writer']);

    first.release();
    const lease2 = await second;
    expect(order).toEqual(['reviewer']);
    lease2.release();
    const lease3 = await third;
    expect(order).toEqual(['reviewer', 'writer']);
    lease3.release();
    other.release();
    expect(getWriteLockStatuses()).toEqual([]);
  });

  it('release idempotent; ikinci kez sıradakini atlatmaz', async () => {
    const a = await acquireWriteLock('/p', owner('a'));
    const bPromise = acquireWriteLock('/p', owner('b'));
    a.release();
    a.release();
    const b = await bPromise;
    expect(getWriteLockStatuses()[0].owner?.agentId).toBe('b');
    b.release();
  });

  it('iptal edilen bekleyen istek kuyruktan düşer, kilit sonrakine geçer', async () => {
    const a = await acquireWriteLock('/p', owner('a'));
    const ctrl = new AbortController();
    const aborted = acquireWriteLock('/p', owner('b'), { signal: ctrl.signal });
    const next = acquireWriteLock('/p', owner('c'));
    ctrl.abort();
    await expect(aborted).rejects.toBeInstanceOf(WriteLockAbortedError);
    expect(getWriteLockStatuses()[0].waiting.map((w) => w.agentId)).toEqual(['c']);
    a.release();
    const lease = await next;
    expect(lease.owner.agentId).toBe('c');
    lease.release();
  });

  it('zaman aşımında hata verir ve kuyruğu bırakır', async () => {
    vi.useFakeTimers();
    const a = await acquireWriteLock('/p', owner('a'));
    const waiting = acquireWriteLock('/p', owner('b'), { timeoutMs: 1_000 });
    const assertion = expect(waiting).rejects.toBeInstanceOf(WriteLockTimeoutError);
    await vi.advanceTimersByTimeAsync(1_100);
    await assertion;
    expect(getWriteLockStatuses()[0].waiting).toEqual([]);
    a.release();
  });

  it('iptal edilmiş sinyalle hiç kuyruğa girmez', async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    await expect(
      acquireWriteLock('/p', owner('a'), { signal: ctrl.signal }),
    ).rejects.toBeInstanceOf(WriteLockAbortedError);
    expect(getWriteLockStatuses()).toEqual([]);
  });

  it('resetWriteLocks bekleyenleri ve sahipleri temizler', async () => {
    await acquireWriteLock('/p', owner('a'));
    const ctrl = new AbortController();
    acquireWriteLock('/p', owner('b'), { signal: ctrl.signal }).catch(() => undefined);
    resetWriteLocks();
    await expect(acquireWriteLock('/p', owner('c'))).resolves.toMatchObject({
      owner: { agentId: 'c' },
    });
  });

  it('dosya kapsamları: farklı dosyalar paralel, aynı dosya sıralı', async () => {
    const a = await acquireWriteLock(fileWriteScope('/p', 'src/a.ts'), owner('a'));
    const b = await acquireWriteLock(fileWriteScope('/p', 'src/b.ts'), owner('b'));
    expect(b.waitedMs).toBe(0);
    expect(getWriteLockStatuses()).toHaveLength(2);

    let secondGranted = false;
    const second = acquireWriteLock(fileWriteScope('/p', './src\\a.ts'), owner('c')).then((l) => {
      secondGranted = true;
      return l;
    });
    await Promise.resolve();
    expect(secondGranted).toBe(false);

    a.release();
    const secondLease = await second;
    expect(secondGranted).toBe(true);
    secondLease.release();
    b.release();
    expect(getWriteLockStatuses()).toEqual([]);
  });

  it('kök kapsamı (exec) altındaki her dosya kapsamıyla çakışır', async () => {
    const file = await acquireWriteLock(fileWriteScope('/p', 'src/a.ts'), owner('a'));
    let rootGranted = false;
    const root = acquireWriteLock('/p', owner('exec')).then((l) => {
      rootGranted = true;
      return l;
    });
    await Promise.resolve();
    expect(rootGranted).toBe(false);
    file.release();
    const rootLease = await root;
    expect(rootGranted).toBe(true);
    rootLease.release();
  });

  it('adalet: çakışmayan istek bekleyeni atlar, çakışan atlayamaz', async () => {
    const a = await acquireWriteLock(fileWriteScope('/p', 'a.ts'), owner('a'));
    const order: string[] = [];
    // Kök bekleyeni: a.ts tutulurken verilemez.
    const rootWait = acquireWriteLock('/p', owner('root')).then((l) => {
      order.push('root');
      return l;
    });
    // b.ts: tutulan a.ts ile çakışmaz ama önündeki kök bekleyeniyle çakışır → bekler.
    const bWait = acquireWriteLock(fileWriteScope('/p', 'b.ts'), owner('b')).then((l) => {
      order.push('b');
      return l;
    });
    // c.ts a.ts ile de kök bekleyeniyle de... kök bekleyeni c.ts ile çakışır (kök üstü)
    // → o da bekler. Önce a.ts'i bırak, kök gelsin.
    a.release();
    const rootLease = await rootWait;
    expect(order).toEqual(['root']);
    rootLease.release();
    const bLease = await bWait;
    expect(order).toEqual(['root', 'b']);
    bLease.release();

    // Çakışmayan atlama: a.ts tutulurken aynı dosyaya bekleyen varken b.ts hemen verilir.
    const a2 = await acquireWriteLock(fileWriteScope('/p', 'a.ts'), owner('a2'));
    const aWait = acquireWriteLock(fileWriteScope('/p', 'a.ts'), owner('a3'));
    const b2 = await acquireWriteLock(fileWriteScope('/p', 'b.ts'), owner('b2'));
    expect(b2.waitedMs).toBe(0);
    b2.release();
    a2.release();
    const a3Lease = await aWait;
    a3Lease.release();
    expect(getWriteLockStatuses()).toEqual([]);
  });

  it('cancelWriteLocksForSession yalnız o oturumun kilitlerini düşürür', async () => {
    const mine = await acquireWriteLock(fileWriteScope('/p', 'a.ts'), {
      agentId: 'a',
      sessionId: 's1',
    });
    const other = acquireWriteLock(fileWriteScope('/p', 'a.ts'), {
      agentId: 'b',
      sessionId: 's2',
    });
    cancelWriteLocksForSession('s1');
    const otherLease = await other;
    expect(otherLease.owner.agentId).toBe('b');
    otherLease.release();
    mine.release(); // idempotent: çoktan düşürüldü, hata yok
    expect(getWriteLockStatuses()).toEqual([]);
  });
});

describe('kapsam yardımcıları', () => {
  it('fileWriteScope kök+giderek birleştirir, güvensizi köke düşürür', () => {
    expect(fileWriteScope('/p/root/', 'src/a.ts')).toBe('/p/root/src/a.ts');
    expect(fileWriteScope('/p', './src\\a.ts')).toBe('/p/src/a.ts');
    expect(fileWriteScope('', 'a.ts')).toBe('workspace:default/a.ts');
    expect(fileWriteScope('/p', '')).toBe('/p');
    expect(fileWriteScope('/p', '/etc/passwd')).toBe('/p');
    expect(fileWriteScope('/p', 'C:/x.ts')).toBe('/p');
  });

  it('scopesConflict sınır-aware önek ilişkisini bilir', () => {
    expect(scopesConflict('/p', '/p')).toBe(true);
    expect(scopesConflict('/p', '/p/src/a.ts')).toBe(true);
    expect(scopesConflict('/p/src/a.ts', '/p/src/b.ts')).toBe(false);
    expect(scopesConflict('/p/src/a', '/p/src/a.ts')).toBe(false);
    expect(scopesConflict('/p', '/other')).toBe(false);
    expect(scopesConflict('workspace:default', 'workspace:default/a.ts')).toBe(true);
  });
});

describe('C2 — summarizeWriteLocks', () => {
  it('boş durumda sıfır özet döner', () => {
    expect(summarizeWriteLocks([])).toEqual({ held: 0, waiting: 0, roots: [], label: '' });
  });

  it('sahip, bekleyen ve kökleri sayar', () => {
    const summary = summarizeWriteLocks([
      { scope: '/a', owner: owner('x'), waiting: [owner('y'), owner('z')] },
      { scope: '/b', owner: null, waiting: [owner('w')] },
    ]);
    expect(summary.held).toBe(1);
    expect(summary.waiting).toBe(3);
    expect(summary.roots).toEqual(['/a', '/b']);
    // İlk kilit tutan sahibin etiketi (agentName varsa o).
    expect(summary.label).toBe('X');
  });
});
