/**
 * Faz 2 — çalışma alanı yazma kilidi.
 *
 * Aynı kökte paralel çalışan ajanlar (koordinatör + worker'lar, hatta farklı
 * oturumlar) aynı dosyaya aynı anda yazarsa sonuç "son yazan kazanır" olur ve
 * diğer ajanın değişikliği kaybolur. Bu modül **köke** bağlı, FIFO sıralı bir
 * yazma kilidi sağlar:
 *
 * - Yalnızca **değiştiren** araçlar kilit alır (`write_file`, `edit_file`,
 *   `propose_patch`, `create_snapshot`, `exec`); okumalar serbesttir.
 * - Kilit yalnızca aracın gerçek yürütmesi sırasında tutulur — onay beklerken
 *   tutulmaz (aksi halde kullanıcı onayı gelene kadar tüm yazarlar kilitlenir).
 * - Sıra adildir (FIFO). Zaman aşımı/iptal kuyruktan düşer, kilit sonrakine geçer.
 * - Durum UI'a `subscribeWriteLocks` + `getWriteLockStatuses` ile yayınlanır.
 *
 * Saf modül: React/store bağımlılığı yok, zamanlayıcı yalnızca `setTimeout`.
 */

export interface WriteLockOwner {
  /** `lead` veya worker profil kimliği. */
  agentId: string;
  agentName?: string;
  sessionId?: string;
}

export interface WriteLockStatus {
  scope: string;
  owner: WriteLockOwner | null;
  /** Kilidi bekleyen ajanlar (sırayla). */
  waiting: WriteLockOwner[];
  /** Kilit alındıysa zaman damgası. */
  acquiredAt?: number;
}

export interface WriteLease {
  scope: string;
  owner: WriteLockOwner;
  /** Ne kadar bekledi (ms) — teşhis/UI için. */
  waitedMs: number;
  /** Idempotent bırakma. */
  release: () => void;
}

interface Waiter {
  owner: WriteLockOwner;
  resolve: (lease: WriteLease) => void;
  reject: (error: Error) => void;
  signal?: AbortSignal;
  onAbort?: () => void;
  timer?: ReturnType<typeof setTimeout>;
  enqueuedAt: number;
}

interface LockState {
  scope: string;
  owner: WriteLockOwner | null;
  acquiredAt: number;
  queue: Waiter[];
}

/** Varsayılan bekleme süresi: uzun bir yazma bloğu için yeterli, sonsuz değil. */
export const WRITE_LOCK_TIMEOUT_MS = 60_000;

const locks = new Map<string, LockState>();
const listeners = new Set<() => void>();
let cachedStatuses: WriteLockStatus[] | null = null;

/** Kilit hatası: araç katmanı modele anlaşılır bir sonuç yazar. */
export class WriteLockTimeoutError extends Error {
  constructor(
    readonly scope: string,
    readonly waitedMs: number,
  ) {
    super(`write lock timeout after ${Math.round(waitedMs / 1000)}s`);
    this.name = 'WriteLockTimeoutError';
  }
}

export class WriteLockAbortedError extends Error {
  constructor(readonly scope: string) {
    super('write lock wait aborted');
    this.name = 'WriteLockAbortedError';
  }
}

/** Kök yolunu kilit anahtarına çevirir (boş/`null` → tek varsayılan kapsam). */
export function writeLockScope(root: string | null | undefined): string {
  const normalized = String(root ?? '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/\/+$/, '');
  return normalized || 'workspace:default';
}

function notify(): void {
  cachedStatuses = null;
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // Dinleyici hatası kilidi bozmaz.
    }
  }
}

function grant(waiter: Waiter, scope: string): void {
  if (waiter.timer) clearTimeout(waiter.timer);
  if (waiter.signal && waiter.onAbort) {
    waiter.signal.removeEventListener('abort', waiter.onAbort);
  }
  const waitedMs = Date.now() - waiter.enqueuedAt;
  let released = false;
  const lease: WriteLease = {
    scope,
    owner: waiter.owner,
    waitedMs,
    release: () => {
      if (released) return;
      released = true;
      releaseLock(scope);
    },
  };
  const state = locks.get(scope);
  if (state) {
    state.owner = waiter.owner;
    state.acquiredAt = Date.now();
  }
  waiter.resolve(lease);
  notify();
}

function takeNext(scope: string): void {
  const state = locks.get(scope);
  if (!state) return;
  while (state.queue.length > 0) {
    const next = state.queue.shift() as Waiter;
    if (next.signal?.aborted) {
      if (next.timer) clearTimeout(next.timer);
      next.reject(new WriteLockAbortedError(scope));
      continue;
    }
    grant(next, scope);
    return;
  }
  state.owner = null;
  state.acquiredAt = 0;
  notify();
}

function releaseLock(scope: string): void {
  const state = locks.get(scope);
  if (!state || state.owner === null) return;
  state.owner = null;
  state.acquiredAt = 0;
  takeNext(scope);
  if (state.owner === null && state.queue.length === 0) locks.delete(scope);
  notify();
}

/**
 * Kilidi alır; sırada bekler. `signal` iptal edilirse (kullanıcı durdurdu)
 * bekleyen istek hemen düşer, kilit başkasına geçer.
 */
export function acquireWriteLock(
  scope: string,
  owner: WriteLockOwner,
  opts: { signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<WriteLease> {
  const key = writeLockScope(scope);
  const timeoutMs = Math.max(1_000, opts.timeoutMs ?? WRITE_LOCK_TIMEOUT_MS);
  if (opts.signal?.aborted) return Promise.reject(new WriteLockAbortedError(key));

  const existing = locks.get(key);
  if (!existing) {
    const state: LockState = { scope: key, owner, acquiredAt: Date.now(), queue: [] };
    locks.set(key, state);
    notify();
    let released = false;
    return Promise.resolve({
      scope: key,
      owner,
      waitedMs: 0,
      release: () => {
        if (released) return;
        released = true;
        releaseLock(key);
      },
    });
  }
  if (existing.owner === null && existing.queue.length === 0) {
    existing.owner = owner;
    existing.acquiredAt = Date.now();
    notify();
    let released = false;
    return Promise.resolve({
      scope: key,
      owner,
      waitedMs: 0,
      release: () => {
        if (released) return;
        released = true;
        releaseLock(key);
      },
    });
  }

  return new Promise<WriteLease>((resolve, reject) => {
    const waiter: Waiter = {
      owner,
      resolve,
      reject,
      enqueuedAt: Date.now(),
      ...(opts.signal ? { signal: opts.signal } : {}),
    };
    if (opts.signal) {
      waiter.onAbort = () => {
        const state = locks.get(key);
        if (!state) return;
        const index = state.queue.indexOf(waiter);
        if (index === -1) return; // Kilit zaten verildi; yürütme kendi iptalini görür.
        state.queue.splice(index, 1);
        if (waiter.timer) clearTimeout(waiter.timer);
        reject(new WriteLockAbortedError(key));
        notify();
      };
      opts.signal.addEventListener('abort', waiter.onAbort, { once: true });
    }
    waiter.timer = setTimeout(() => {
      const state = locks.get(key);
      if (!state) return;
      const index = state.queue.indexOf(waiter);
      if (index === -1) return;
      state.queue.splice(index, 1);
      if (waiter.signal && waiter.onAbort) {
        waiter.signal.removeEventListener('abort', waiter.onAbort);
      }
      reject(new WriteLockTimeoutError(key, Date.now() - waiter.enqueuedAt));
      notify();
    }, timeoutMs);
    existing.queue.push(waiter);
    notify();
  });
}

/** UI için anlık kilit durumları (değişmedikçe aynı dizi referansı). */
export function getWriteLockStatuses(): WriteLockStatus[] {
  if (cachedStatuses) return cachedStatuses;
  cachedStatuses = [...locks.values()]
    .filter((s) => s.owner !== null || s.queue.length > 0)
    .sort((a, b) => a.scope.localeCompare(b.scope))
    .map((s) => ({
      scope: s.scope,
      owner: s.owner,
      waiting: s.queue.map((w) => w.owner),
      ...(s.acquiredAt ? { acquiredAt: s.acquiredAt } : {}),
    }));
  return cachedStatuses;
}

/** Kilit durumu değişince çağrılır (React `useSyncExternalStore`). */
export function subscribeWriteLocks(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Test/oturum kapanışı: tüm kilitleri ve bekleyenleri temizler. */
export function resetWriteLocks(): void {
  for (const state of locks.values()) {
    for (const waiter of state.queue) {
      if (waiter.timer) clearTimeout(waiter.timer);
      if (waiter.signal && waiter.onAbort) {
        waiter.signal.removeEventListener('abort', waiter.onAbort);
      }
      waiter.reject(new WriteLockAbortedError(state.scope));
    }
    state.queue = [];
    state.owner = null;
  }
  locks.clear();
  notify();
}

/**
 * Bir oturuma ait bekleyenleri ve sahipleri kilitten düşer.
 *
 * Kullanıcı tek oturumu durdurduğunda diğer oturumların (aynı kökte çalışan)
 * kilitleri korunur — global `resetWriteLocks` yalnızca uygulama kapanışı/
 * toplu durdurmada çağrılır.
 */
export function cancelWriteLocksForSession(sessionId: string): void {
  if (!sessionId) return;
  for (const state of locks.values()) {
    let changed = false;
    if (state.owner?.sessionId === sessionId) {
      state.owner = null;
      state.acquiredAt = 0;
      changed = true;
    }
    for (let i = state.queue.length - 1; i >= 0; i--) {
      const waiter = state.queue[i];
      if (waiter.owner.sessionId !== sessionId) continue;
      state.queue.splice(i, 1);
      if (waiter.timer) clearTimeout(waiter.timer);
      if (waiter.signal && waiter.onAbort) {
        waiter.signal.removeEventListener('abort', waiter.onAbort);
      }
      waiter.reject(new WriteLockAbortedError(state.scope));
      changed = true;
    }
    if (changed) {
      if (state.owner === null) takeNext(state.scope);
      if (state.owner === null && state.queue.length === 0) locks.delete(state.scope);
      notify();
    }
  }
}

/** Kilidi tutan ajan adı (UI etiketi için kısa yardımcı). */
export function writeLockLabel(owner: WriteLockOwner | null): string {
  if (!owner) return '';
  return owner.agentName?.trim() || owner.agentId;
}

/**
 * C2 — oturumlar arası özet.
 *
 * `TeamBar` yalnız aktif oturumun kökünü izler; AgentManager/Titlebar gibi
 * yüzeyler "şu anda herhangi bir kökte yazma var mı" sorusunu sorar. Bu
 * yardımcı saf tutulur: UI metni çağıranda (i18n) üretilir.
 */
export interface WriteLockSummary {
  /** Kilit tutan kapsam sayısı. */
  held: number;
  /** Kilit bekleyen ajan sayısı. */
  waiting: number;
  /** Kilit içeren kapsamlar (kök yolları; sıralı). */
  roots: string[];
  /** İlk kilit sahibinin etiketi (yoksa boş). */
  label: string;
}

export function summarizeWriteLocks(statuses: readonly WriteLockStatus[]): WriteLockSummary {
  let held = 0;
  let waiting = 0;
  const roots: string[] = [];
  let label = '';
  for (const status of statuses) {
    roots.push(status.scope);
    if (status.owner) {
      held += 1;
      if (!label) label = writeLockLabel(status.owner);
    }
    waiting += status.waiting.length;
  }
  return { held, waiting, roots, label };
}
