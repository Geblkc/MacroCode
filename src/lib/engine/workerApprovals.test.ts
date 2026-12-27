import { describe, expect, it } from 'vitest';
import {
  createWorkerApprovalGate,
  isWorkerRunApproval,
  splitWorkerDecisions,
  WorkerApprovalAbortedError,
} from './workerApprovals';

function deferredSignal(): { signal: AbortSignal; abort: () => void } {
  const ctrl = new AbortController();
  return { signal: ctrl.signal, abort: () => ctrl.abort() };
}

describe('WorkerApprovalGate', () => {
  it('tüm kararlar gelince kayıt sırasıyla çözer', async () => {
    const gate = createWorkerApprovalGate();
    const p = gate.register({ sessionId: 's1', runId: 'r1', ids: ['a', 'b'] });
    expect(gate.isWaiting('a')).toBe(true);
    expect(gate.isWaiting('b')).toBe(true);
    expect(gate.size).toBe(2);
    expect(gate.settle('b', false)).toBe(true);
    expect(gate.size).toBe(1);
    expect(gate.settle('a', true)).toBe(true);
    await expect(p).resolves.toEqual([
      { id: 'a', approved: true },
      { id: 'b', approved: false },
    ]);
    expect(gate.size).toBe(0);
    expect(gate.isWaiting('a')).toBe(false);
    // Geçmiş id hatırlanır (geç tıklama lead'e gitmesin).
    expect(gate.wasWorkerApproval('a')).toBe(true);
    // Çözülmüş id'ye ikinci karar tüketilmez.
    expect(gate.settle('a', true)).toBe(false);
  });

  it('iptal sinyali bekleyicileri temizler ve sözü reddeder', async () => {
    const gate = createWorkerApprovalGate();
    const sig = deferredSignal();
    const p = gate.register({ sessionId: 's1', runId: 'r1', ids: ['a', 'b'] }, sig.signal);
    sig.abort();
    await expect(p).rejects.toBeInstanceOf(WorkerApprovalAbortedError);
    expect(gate.size).toBe(0);
    expect(gate.isWaiting('a')).toBe(false);
    // Kayıt yine de geçmişte kalır → stale kart koruması.
    expect(gate.wasWorkerApproval('a')).toBe(true);
    expect(gate.settle('a', true)).toBe(false);
  });

  it('zaten iptal edilmiş sinyalle kayıt hemen reddeder', async () => {
    const gate = createWorkerApprovalGate();
    const ctrl = new AbortController();
    ctrl.abort();
    await expect(
      gate.register({ sessionId: 's1', runId: 'r1', ids: ['a'] }, ctrl.signal),
    ).rejects.toBeInstanceOf(WorkerApprovalAbortedError);
    expect(gate.size).toBe(0);
  });

  it('boş id listesi hemen boş karar döner', async () => {
    const gate = createWorkerApprovalGate();
    await expect(gate.register({ sessionId: 's1', runId: 'r1', ids: [] })).resolves.toEqual([]);
  });

  it('yinelenen id tekilleştirilir', async () => {
    const gate = createWorkerApprovalGate();
    const p = gate.register({ sessionId: 's1', runId: 'r1', ids: ['a', 'a'] });
    expect(gate.size).toBe(1);
    expect(gate.settle('a', true)).toBe(true);
    await expect(p).resolves.toEqual([{ id: 'a', approved: true }]);
  });

  it('iki worker birbirinden bağımsızdır; aynı oturumda karışmaz', async () => {
    const gate = createWorkerApprovalGate();
    const p1 = gate.register({ sessionId: 's1', runId: 'r1', ids: ['a1', 'a2'] });
    const p2 = gate.register({ sessionId: 's1', runId: 'r2', ids: ['b1'] });
    expect(gate.size).toBe(3);
    gate.settle('b1', true);
    await expect(p2).resolves.toEqual([{ id: 'b1', approved: true }]);
    expect(gate.isWaiting('a1')).toBe(true);
    expect(gate.isWaiting('a2')).toBe(true);
    gate.settle('a1', false);
    gate.settle('a2', true);
    await expect(p1).resolves.toEqual([
      { id: 'a1', approved: false },
      { id: 'a2', approved: true },
    ]);
    expect(gate.size).toBe(0);
  });

  it('bilinmeyen id settle false döner', () => {
    const gate = createWorkerApprovalGate();
    expect(gate.settle('yok', true)).toBe(false);
    expect(gate.wasWorkerApproval('yok')).toBe(false);
  });

  it('geçmiş id listesi sınırı aşınca en eski kayıt düşer', () => {
    const gate = createWorkerApprovalGate();
    for (let i = 0; i < 600; i++) {
      void gate.register({ sessionId: 's', runId: `r${i}`, ids: [`id-${i}`] }).catch(() => {});
    }
    // En eski kayıt unutulur; en yeni kayıt hatırlanır.
    expect(gate.wasWorkerApproval('id-0')).toBe(false);
    expect(gate.wasWorkerApproval('id-599')).toBe(true);
  });

  it('iptal edilen batch, sonradan gelen kayıtları silmez', async () => {
    const gate = createWorkerApprovalGate();
    const sig = deferredSignal();
    const p1 = gate.register({ sessionId: 's1', runId: 'r1', ids: ['a'] }, sig.signal);
    sig.abort();
    await expect(p1).rejects.toBeInstanceOf(WorkerApprovalAbortedError);
    const p2 = gate.register({ sessionId: 's1', runId: 'r2', ids: ['a'] });
    expect(gate.settle('a', true)).toBe(true);
    await expect(p2).resolves.toEqual([{ id: 'a', approved: true }]);
  });
});

describe('splitWorkerDecisions', () => {
  it('worker kararlarını lead kararlarından ayırır', () => {
    const gate = createWorkerApprovalGate();
    void gate.register({ sessionId: 's1', runId: 'r1', ids: ['w1'] });
    const { worker, rest } = splitWorkerDecisions([{ id: 'w1' }, { id: 'lead-1' }], gate);
    expect(worker.map((d) => d.id)).toEqual(['w1']);
    expect(rest.map((d) => d.id)).toEqual(['lead-1']);
  });

  it('çözülmüş/iptal edilmiş eski worker id’si yine worker sayılır (lead’e sızmaz)', async () => {
    const gate = createWorkerApprovalGate();
    const p = gate.register({ sessionId: 's1', runId: 'r1', ids: ['w1'] });
    gate.settle('w1', true);
    await p;
    const { worker, rest } = splitWorkerDecisions([{ id: 'w1' }, { id: 'lead-1' }], gate);
    expect(worker.map((d) => d.id)).toEqual(['w1']);
    expect(rest.map((d) => d.id)).toEqual(['lead-1']);
  });

  it('hiç worker’a ait olmayan kararların hepsi rest’e gider', () => {
    const gate = createWorkerApprovalGate();
    const { worker, rest } = splitWorkerDecisions([{ id: 'a' }, { id: 'b' }], gate);
    expect(worker).toEqual([]);
    expect(rest).toHaveLength(2);
  });
});

describe('isWorkerRunApproval', () => {
  it('lead onayı worker sayılmaz', () => {
    expect(isWorkerRunApproval({ agentId: 'lead', runId: 'r1' })).toBe(false);
    expect(isWorkerRunApproval({ runId: 'r1' })).toBe(false);
    expect(isWorkerRunApproval({})).toBe(false);
  });

  it('agentId’si lead dışı olan koşu onayı worker’dır', () => {
    expect(isWorkerRunApproval({ agentId: 'writer', runId: 'w1' })).toBe(true);
    // runId yoksa worker koşusuna bağlanamaz.
    expect(isWorkerRunApproval({ agentId: 'writer' })).toBe(false);
  });
});
