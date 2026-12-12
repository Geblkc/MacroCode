import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  acquireWriteLock,
  getWriteLockStatuses,
  resetWriteLocks,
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
