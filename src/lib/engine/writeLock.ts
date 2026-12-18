/**
 * Faz 2 — çalışma alanı yazma kilidi.
 *
 * Aynı kökte paralel çalışan ajanlar (koordinatör + worker'lar, hatta farklı
 * oturumlar) aynı dosyaya aynı anda yazarsa sonuç "son yazan kazanır" olur ve
 * diğer ajanın değişikliği kaybolur. Bu modül **hiyerarşik kapsamlı**, FIFO
 * sıralı bir yazma kilidi sağlar:
 *
 * - Dosya bazlı araçlar (`write_file`, `edit_file`, `propose_patch`) yalnız
 *   hedef dosyanın kapsamını (`<kök>/<yol>`) alır; farklı dosyalar çakışmaz
 *   ve paralel yazılabilir.
 * - Kök bazlı araçlar (`exec`, `create_snapshot`) kök kapsamını alır ve
 *   altındaki **her** dosya kapsamıyla çakışır (komut/snapshot her şeyi
 *   değiştirebilir).
 * - Kilit yalnızca aracın gerçek yürütmesi sırasında tutulur — onay beklerken
 *   tutulmaz (aksi halde kullanıcı onayı gelene kadar tüm yazarlar kilitlenir).
 * - Sıra adildir (FIFO): çakışan istekler sırayı atlayamaz; çakışmayan
 *   istekler kuyruğun önündekini beklemez. Zaman aşımı/iptal kuyruktan düşer,
 *   kilit sonrakine geçer.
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

interface HeldLease {
  id: number;
  scope: string;
  owner: WriteLockOwner;
  acquiredAt: number;
}

interface Waiter {
  scope: string;
  owner: WriteLockOwner;
  resolve: (lease: WriteLease) => void;
  reject: (error: Error) => void;
  enqueuedAt: number;
  /** İlk denemede hemen verilirse bekleme süresi kesin 0 sayılır. */
  immediate: boolean;
  signal?: AbortSignal;
  onAbort?: () => void;
  timer?: ReturnType<typeof setTimeout>;
}

/** Varsayılan bekleme süresi: uzun bir yazma bloğu için yeterli, sonsuz değil. */
export const WRITE_LOCK_TIMEOUT_MS = 60_000;

let held: HeldLease[] = [];
let queue: Waiter[] = [];
let nextLeaseId = 1;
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

/**
 * Workspace-göreli bir dosya yolunun kilit kapsamı: `<kök>/<yol>`.
 * Yol yoksa ya da mutlak/güvensiz görünüyorsa kök kapsamına düşülür
 * (daha geniş kilit = daha güvenli taraf).
 */
export function fileWriteScope(root: string | null | undefined, path: unknown): string {
  const base = writeLockScope(root);
  const rel = String(path ?? '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/\/+$/, '');
  if (!rel || rel.startsWith('/') || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(rel)) return base;
  return `${base}/${rel}`;
}

/**
 * İki kapsam çakışır mı? Aynı kapsam ya da biri diğerinin üst dizini ise
 * çakışır (`/p` kökü `/p/src/a.ts` dosya kapsamıyla çakışır; `/p/src/a.ts`
 * ile `/p/src/b.ts` çakışmaz; `/p/src/a` ile `/p/src/a.ts` çakışmaz —
 * sınır dizin ayracıdır).
 */
export function scopesConflict(a: string, b: string): boolean {
  const left = writeLockScope(a);
  const right = writeLockScope(b);
  return left === right || left.startsWith(`${right}/`) || right.startsWith(`${left}/`);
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

function makeLease(entry: HeldLease, waitedMs: number): WriteLease {
  let released = false;
  return {
    scope: entry.scope,
    owner: entry.owner,
    waitedMs,
    release: () => {
      if (released) return;
      released = true;
      held = held.filter((h) => h.id !== entry.id);
      tryGrantQueue();
      notify();
    },
  };
}

function grantWaiter(waiter: Waiter): void {
  if (waiter.timer) clearTimeout(waiter.timer);
  if (waiter.signal && waiter.onAbort) {
    waiter.signal.removeEventListener('abort', waiter.onAbort);
  }
  const entry: HeldLease = {
    id: nextLeaseId++,
    scope: waiter.scope,
    owner: waiter.owner,
    acquiredAt: Date.now(),
  };
  held.push(entry);
  waiter.resolve(
    makeLease(entry, waiter.immediate ? 0 : Math.max(0, Date.now() - waiter.enqueuedAt)),
  );
}

/** Bekleyen, tutulanlarla ve önündeki bekleyenlerle çakışmıyorsa verilebilir. */
function tryGrantQueue(): void {
  for (const waiter of [...queue]) {
    const index = queue.indexOf(waiter);
    if (index === -1) continue; // Bu turda çoktan verildi/düştü.
    const blockedByHeld = held.some((h) => scopesConflict(h.scope, waiter.scope));
    const blockedByEarlier = queue
      .slice(0, index)
      .some((w) => scopesConflict(w.scope, waiter.scope));
    if (blockedByHeld || blockedByEarlier) continue;
    queue.splice(index, 1);
    grantWaiter(waiter);
  }
}

function dropWaiter(waiter: Waiter, error: Error): void {
  const index = queue.indexOf(waiter);
  if (index === -1) return;
  queue.splice(index, 1);
  if (waiter.timer) clearTimeout(waiter.timer);
  if (waiter.signal && waiter.onAbort) {
    waiter.signal.removeEventListener('abort', waiter.onAbort);
  }
  waiter.reject(error);
  // Önündeki engel kalktıysa arkadakiler ilerleyebilir.
  tryGrantQueue();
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

  return new Promise<WriteLease>((resolve, reject) => {
    const waiter: Waiter = {
      scope: key,
      owner,
      resolve,
      reject,
      enqueuedAt: Date.now(),
      immediate: true,
      ...(opts.signal ? { signal: opts.signal } : {}),
    };
    if (opts.signal) {
      waiter.onAbort = () => dropWaiter(waiter, new WriteLockAbortedError(key));
      opts.signal.addEventListener('abort', waiter.onAbort, { once: true });
    }
    waiter.timer = setTimeout(
      () => dropWaiter(waiter, new WriteLockTimeoutError(key, Date.now() - waiter.enqueuedAt)),
      timeoutMs,
    );
    queue.push(waiter);
    tryGrantQueue();
    // Hemen verildiyse grantWaiter zamanlayıcıyı/izleyiciyi temizledi ama
    // durum değişti (yeni sahip ya da yeni bekleyen) — UI'a bildir.
    if (queue.includes(waiter)) waiter.immediate = false;
    notify();
  });
}

/** UI için anlık kilit durumları (değişmedikçe aynı dizi referansı). */
export function getWriteLockStatuses(): WriteLockStatus[] {
  if (cachedStatuses) return cachedStatuses;
  const byScope = new Map<string, WriteLockStatus>();
  const entryFor = (scope: string): WriteLockStatus => {
    let entry = byScope.get(scope);
    if (!entry) {
      entry = { scope, owner: null, waiting: [] };
      byScope.set(scope, entry);
    }
    return entry;
  };
  for (const h of held) {
    const entry = entryFor(h.scope);
    entry.owner = h.owner;
    entry.acquiredAt = h.acquiredAt;
  }
  for (const w of queue) {
    entryFor(w.scope).waiting.push(w.owner);
  }
  cachedStatuses = [...byScope.values()].sort((a, b) => a.scope.localeCompare(b.scope));
  return cachedStatuses;
}

/** Kilit durumu değişince çağrılır (React `useSyncExternalStore`). */
export function subscribeWriteLocks(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Test/oturum kapanışı: tüm kilitleri ve bekleyenleri temizler. */
export function resetWriteLocks(): void {
  const waiters = queue;
  queue = [];
  held = [];
  for (const waiter of waiters) {
    if (waiter.timer) clearTimeout(waiter.timer);
    if (waiter.signal && waiter.onAbort) {
      waiter.signal.removeEventListener('abort', waiter.onAbort);
    }
    waiter.reject(new WriteLockAbortedError(waiter.scope));
  }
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
  let changed = false;

  const droppedHeld = held.filter((h) => h.owner.sessionId === sessionId);
  if (droppedHeld.length > 0) {
    held = held.filter((h) => h.owner.sessionId !== sessionId);
    changed = true;
  }

  const mine = queue.filter((w) => w.owner.sessionId === sessionId);
  if (mine.length > 0) {
    queue = queue.filter((w) => w.owner.sessionId !== sessionId);
    for (const waiter of mine) {
      changed = true;
      if (waiter.timer) clearTimeout(waiter.timer);
      if (waiter.signal && waiter.onAbort) {
        waiter.signal.removeEventListener('abort', waiter.onAbort);
      }
      waiter.reject(new WriteLockAbortedError(waiter.scope));
    }
  }

  if (changed) {
    tryGrantQueue();
    notify();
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
 * `TeamPane` yalnız aktif oturumun kökünü izler; AgentManager/Titlebar gibi
 * yüzeyler "şu anda herhangi bir kökte yazma var mı" sorusunu sorar. Bu
 * yardımcı saf tutulur: UI metni çağıranda (i18n) üretilir.
 */
export interface WriteLockSummary {
  /** Kilit tutan kapsam sayısı. */
  held: number;
  /** Kilit bekleyen ajan sayısı. */
  waiting: number;
  /** Kilit içeren kapsamlar (dosya/kök yolları; sıralı). */
  roots: string[];
  /** İlk kilit sahibinin etiketi (yoksa boş). */
  label: string;
}

export function summarizeWriteLocks(statuses: readonly WriteLockStatus[]): WriteLockSummary {
  let heldCount = 0;
  let waiting = 0;
  const roots: string[] = [];
  let label = '';
  for (const status of statuses) {
    roots.push(status.scope);
    if (status.owner) {
      heldCount += 1;
      if (!label) label = writeLockLabel(status.owner);
    }
    waiting += status.waiting.length;
  }
  return { held: heldCount, waiting, roots, label };
}
