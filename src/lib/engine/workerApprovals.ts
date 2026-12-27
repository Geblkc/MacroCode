/**
 * Worker onay kapısı — run bazlı onay yönlendirmesinin saf koordinasyonu.
 *
 * Takım worker'ları üst run'ın `delegate` çağrısı içinde koşar; bir worker
 * `needs-approval` ile durduğunda onay kartı **lead'in kutusuna değil kendi
 * run'ına** bağlanır (B2: `pending_approvals.agent_id/run_id`). Bu modül
 * çalışan worker'ların hangi onay id'lerini beklediğini tutar:
 *
 * - `register` bir worker'ın bekleyen çağrı grubunu kaydeder ve tüm kararlar
 *   gelene kadar bekleyen bir söz verir; iptal sinyali sözü reddeder.
 * - `settle` kullanıcı kararını (onay/ret) doğru bekleyiciye iletir.
 * - `wasWorkerApproval` geçmiş id'leri de hatırlar: iptal/gecikmeli tıklamada
 *   kalan bir kart yanlışlıkla lead run'ına `resolve` olarak gitmez.
 *
 * Ağ/DB/React bağımlılığı yoktur; `useAgent` ve testler bunu kullanır.
 */

export interface WorkerDecision {
  id: string;
  approved: boolean;
}

export interface WorkerApprovalBatch {
  sessionId: string;
  runId: string;
  ids: readonly string[];
}

/** Worker onay beklerken koşu iptal edildi / zaman aşımına uğradı. */
export class WorkerApprovalAbortedError extends Error {
  constructor() {
    super('worker approval wait aborted');
    this.name = 'WorkerApprovalAbortedError';
  }
}

/** Geçmiş id hatırlama üst sınırı (bellek sınırlı kalsın). */
export const KNOWN_WORKER_APPROVAL_LIMIT = 512;

interface Waiter {
  batch: symbol;
  sessionId: string;
  runId: string;
  settle: (approved: boolean) => void;
}

export class WorkerApprovalGate {
  private readonly waiters = new Map<string, Waiter>();
  private readonly knownIds = new Set<string>();

  /**
   * Bir worker'ın bekleyen onay id'lerini kaydeder.
   *
   * Tüm id'ler için karar gelince `WorkerDecision[]` (kayıt sırasıyla) döner.
   * `signal` iptal olursa bekleyiciler temizlenir ve söz
   * `WorkerApprovalAbortedError` ile reddedilir.
   */
  register(batch: WorkerApprovalBatch, signal?: AbortSignal): Promise<WorkerDecision[]> {
    const ids = [...new Set(batch.ids.map(String))];
    if (ids.length === 0) return Promise.resolve([]);
    if (signal?.aborted) return Promise.reject(new WorkerApprovalAbortedError());

    return new Promise((resolve, reject) => {
      const token = Symbol(batch.runId);
      const decisions = new Map<string, boolean>();

      const cleanup = (): void => {
        for (const id of ids) {
          if (this.waiters.get(id)?.batch === token) this.waiters.delete(id);
        }
        signal?.removeEventListener('abort', onAbort);
      };
      const onAbort = (): void => {
        cleanup();
        reject(new WorkerApprovalAbortedError());
      };
      const maybeResolve = (): void => {
        if (decisions.size < ids.length) return;
        cleanup();
        resolve(ids.map((id) => ({ id, approved: decisions.get(id) === true })));
      };

      for (const id of ids) {
        this.remember(id);
        // Tool çağrısı id'leri tekildir; aynı id ile ikinci bir kayıt gelirse
        // önceki bekleyici sızmasın diye doğrudan üzerine yazılır.
        this.waiters.set(id, {
          batch: token,
          sessionId: batch.sessionId,
          runId: batch.runId,
          settle: (approved) => {
            if (decisions.has(id)) return;
            decisions.set(id, approved);
            maybeResolve();
          },
        });
      }
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  /** Bu id için şu an canlı bir worker bekliyor mu? */
  isWaiting(id: string): boolean {
    return this.waiters.has(id);
  }

  /** Bu id bu süreçte hiç worker onayı olarak kaydedildi mi? */
  wasWorkerApproval(id: string): boolean {
    return this.knownIds.has(id);
  }

  /** Kullanıcı kararını canlı bekleyiciye iletir; tüketildiyse `true`. */
  settle(id: string, approved: boolean): boolean {
    const waiter = this.waiters.get(id);
    if (!waiter) return false;
    // Kararı alınan id artık "bekliyor" sayılmaz; aynı karta ikinci tıklama
    // tüketilmez. Batch'in kalan id'leri gelene kadar söz açık kalır.
    this.waiters.delete(id);
    waiter.settle(approved);
    return true;
  }

  /** Bekleyen worker onayı sayısı (tanılama/test). */
  get size(): number {
    return this.waiters.size;
  }

  private remember(id: string): void {
    if (this.knownIds.has(id)) return;
    if (this.knownIds.size >= KNOWN_WORKER_APPROVAL_LIMIT) {
      const oldest = this.knownIds.values().next().value;
      if (oldest !== undefined) this.knownIds.delete(oldest);
    }
    this.knownIds.add(id);
  }
}

export function createWorkerApprovalGate(): WorkerApprovalGate {
  return new WorkerApprovalGate();
}

/**
 * Kullanıcı kararlarını worker'a ait olanlar ve lead'e kalanlar diye ayırır.
 * `wasWorkerApproval` bilerek dahil: iptal edilmiş/çözülmüş eski bir worker
 * kartına geç tıklama lead run'ına `resolve` olarak gitmemeli.
 */
export function splitWorkerDecisions<T extends { id: string }>(
  decisions: readonly T[],
  gate: Pick<WorkerApprovalGate, 'isWaiting' | 'wasWorkerApproval'>,
): { worker: T[]; rest: T[] } {
  const worker: T[] = [];
  const rest: T[] = [];
  for (const d of decisions) {
    if (gate.isWaiting(d.id) || gate.wasWorkerApproval(d.id)) worker.push(d);
    else rest.push(d);
  }
  return { worker, rest };
}

/**
 * Kalıcı onay kaydı bir worker koşusuna mı ait? (`agentId` lead dışı + runId)
 *
 * Restart'ta bu kartlar geri yüklenmez: worker koşusu süreçle ölür, lead'in
 * `delegate` çağrısı yeniden sürülürken kartı worker kendisi yeniden üretir.
 */
export function isWorkerRunApproval(a: {
  agentId?: string | null;
  runId?: string | null;
}): boolean {
  return Boolean(a.runId && a.agentId && a.agentId !== 'lead');
}
