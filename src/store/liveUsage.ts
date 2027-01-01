/**
 * Canlı kullanım store'u — oturum başına anlık input/output + tok/s.
 *
 * Neden ayrı store?
 * `useSessionStore` her değişimde tüm oturum ağacını kopyalar ve türev
 * aboneliklerini (`usageRevision`) tetikler. Canlı sayaç saniyede birkaç kez
 * güncellendiği için buraya yazmak streaming performans kurallarını
 * (`deltaBatch`, `sessionInsightsCache`) bozardı. Bu store yalnız sayaç
 * taşır; oturum verisine hiç dokunmaz.
 *
 * Yayın sıklığı `PUBLISH_MS` ile kısıtlıdır (öndeki + sondaki kenar):
 * - delta geldikçe sayaç güncellenir, ancak store'a en fazla `PUBLISH_MS`'de
 *   bir yazılır; bekleyen son değer zamanlayıcıyla yayımlanır.
 * - Sekme gizliyken (`document.hidden`) erteleme yapılır: görünmez ekran
 *   için render üretilmez, sekme görünür olunca tazelenir.
 * - `end()` akış bittiğinde son değeri zorla yayımlar ve kısa bir süre sonra
 *   kaydı düşürür (biriken hayalet sayaç olmasın).
 *
 * Ölçümün kendisi saf `lib/liveUsage.ts`'tedir; bu modül yalnız yaşam döngüsü
 * ve yayın katmanıdır.
 */
import { create } from 'zustand';
import { createLiveMeter, type LiveMeter, type LiveUsageInput } from '../lib/liveUsage';

/** İki store yazımı arasındaki asgari süre (ms). ~8 Hz: gözle akıcı, ucuz. */
export const PUBLISH_MS = 120;

/** Akış bittikten sonra son değerin ekranda kalma süresi (ms). */
export const LINGER_MS = 1500;

export interface LiveUsageEntry {
  input: number;
  output: number;
  /** Anlık token/sn; `null` = ölçülemedi (akış çok yeni) veya akış yok. */
  tokensPerSec: number | null;
  /** `output` tahmin mi (gerçek usage henüz gelmedi). */
  estimated: boolean;
  /** Akış sürüyor mu. */
  active: boolean;
  updatedAt: number;
}

interface LiveUsageStore {
  entries: Record<string, LiveUsageEntry>;
}

export const useLiveUsageStore = create<LiveUsageStore>(() => ({ entries: {} }));

interface Runtime {
  meter: LiveMeter;
  active: boolean;
  /** Zamanlayıcı: bekleyen yayın var mı. */
  timer: ReturnType<typeof setTimeout> | null;
  /** Kaydı düşürme zamanlayıcısı (akış bittiğinden sonra). */
  linger: ReturnType<typeof setTimeout> | null;
  lastPublishAt: number;
}

/** Oturum başına çalışma zamanı durumu — store'a girmez (React state değil). */
const runtimes = new Map<string, Runtime>();

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function hidden(): boolean {
  return typeof document !== 'undefined' && document.hidden;
}

function writeEntry(sessionId: string, entry: LiveUsageEntry): void {
  useLiveUsageStore.setState((state) => ({
    entries: { ...state.entries, [sessionId]: entry },
  }));
}

/** Anlık görüntüyü store'a yazar (değer değişmediyse hiç yazmaz). */
function publish(sessionId: string, rt: Runtime): void {
  const snap = rt.meter.snapshot();
  const prev = useLiveUsageStore.getState().entries[sessionId];
  const next: LiveUsageEntry = {
    input: snap.input,
    output: snap.output,
    tokensPerSec: rt.active ? snap.tokensPerSec : (snap.tokensPerSec ?? prev?.tokensPerSec ?? null),
    estimated: snap.estimated,
    active: rt.active,
    updatedAt: Date.now(),
  };
  rt.lastPublishAt = nowMs();
  if (
    prev &&
    prev.input === next.input &&
    prev.output === next.output &&
    prev.tokensPerSec === next.tokensPerSec &&
    prev.estimated === next.estimated &&
    prev.active === next.active
  ) {
    return;
  }
  writeEntry(sessionId, next);
}

/** Bekleyen yayını (gizli sekme dışında) şimdi yapar. */
function publishNow(sessionId: string, rt: Runtime): void {
  if (rt.timer !== null) {
    clearTimeout(rt.timer);
    rt.timer = null;
  }
  publish(sessionId, rt);
}

/** Throttle'lı yayın: son yazmadan `PUBLISH_MS` geçtiyse hemen, değilse sonda. */
function schedulePublish(sessionId: string, rt: Runtime): void {
  // Gizli sekmede render üretme ve zamanlayıcı kurma: sayaç bellekte birikir,
  // sekme görünür olunca `flushPendingLiveUsage` tek yazmada yayımlar.
  if (hidden()) return;
  if (rt.timer !== null) return;
  const elapsed = nowMs() - rt.lastPublishAt;
  const wait = Math.max(0, PUBLISH_MS - elapsed);
  rt.timer = setTimeout(() => {
    rt.timer = null;
    const current = runtimes.get(sessionId);
    if (!current) return;
    if (hidden()) return;
    publish(sessionId, current);
  }, wait);
}

function runtimeFor(sessionId: string, inputSeed?: number): Runtime {
  let rt = runtimes.get(sessionId);
  if (rt) return rt;
  rt = {
    meter: createLiveMeter({ inputSeed }),
    active: false,
    timer: null,
    linger: null,
    lastPublishAt: 0,
  };
  runtimes.set(sessionId, rt);
  return rt;
}

/** Yeni tur/akış başladı: sayaç sıfırlanır (girdi tohumu verilebilir). */
export function beginLiveUsage(sessionId: string, inputSeed?: number): void {
  const rt = runtimeFor(sessionId, inputSeed);
  if (rt.linger !== null) {
    clearTimeout(rt.linger);
    rt.linger = null;
  }
  rt.meter.reset(inputSeed);
  rt.active = true;
  rt.lastPublishAt = 0;
  schedulePublish(sessionId, rt);
}

/** Gelen metin deltası (token tahmini chars/4). */
export function pushLiveText(sessionId: string, delta: string): void {
  if (!delta) return;
  const rt = runtimes.get(sessionId);
  if (!rt || !rt.active) return;
  rt.meter.pushText(delta);
  schedulePublish(sessionId, rt);
}

/** Gelen reasoning deltası (üretilen token sayılır). */
export function pushLiveReasoning(sessionId: string, delta: string): void {
  if (!delta) return;
  const rt = runtimes.get(sessionId);
  if (!rt || !rt.active) return;
  rt.meter.pushReasoning(delta);
  schedulePublish(sessionId, rt);
}

/** Gerçek usage geldiğinde mutabakat (kümülatif event'ler → max). */
export function reconcileLiveUsage(sessionId: string, usage: LiveUsageInput): void {
  const rt = runtimes.get(sessionId);
  if (!rt) return;
  rt.meter.reconcile(usage);
  if (rt.active) schedulePublish(sessionId, rt);
}

/**
 * Akış bitti: son hız dondurulur, son değer hemen yayımlanır, kayıt kısa bir
 * süre sonra düşürülür (son değer ekranda kalıp kaybolur).
 */
export function endLiveUsage(sessionId: string): void {
  const rt = runtimes.get(sessionId);
  if (!rt) return;
  if (!rt.active && rt.linger === null) return;
  rt.meter.finish();
  rt.active = false;
  publishNow(sessionId, rt);
  if (rt.linger !== null) clearTimeout(rt.linger);
  rt.linger = setTimeout(() => {
    rt.linger = null;
    // Akış bu arada yeniden başladıysa dokunma.
    if (rt.active) return;
    dropLiveUsage(sessionId);
  }, LINGER_MS);
}

/** Kaydı tümüyle düşür (oturum silindi, yeni tur başladı vb.). */
export function dropLiveUsage(sessionId: string): void {
  const rt = runtimes.get(sessionId);
  if (rt) {
    if (rt.timer !== null) clearTimeout(rt.timer);
    if (rt.linger !== null) clearTimeout(rt.linger);
    runtimes.delete(sessionId);
  }
  useLiveUsageStore.setState((state) => {
    if (!(sessionId in state.entries)) return state;
    const entries = { ...state.entries };
    delete entries[sessionId];
    return { entries };
  });
}

/** Sekme görünür olunca bekleyen sayaçları tazele (gizliyken yayın yoktu). */
export function flushPendingLiveUsage(): void {
  for (const [sessionId, rt] of runtimes) {
    if (!rt.active) continue;
    publishNow(sessionId, rt);
  }
}

/** Yalnız test/teşhis için: tüm sayaçları temizle. */
export function resetLiveUsage(): void {
  for (const id of [...runtimes.keys()]) dropLiveUsage(id);
  useLiveUsageStore.setState({ entries: {} });
}

/** Oturumun anlık sayaç görüntüsü (yoksa `null`). */
export function liveUsageFor(sessionId: string | null | undefined): LiveUsageEntry | null {
  if (!sessionId) return null;
  return useLiveUsageStore.getState().entries[sessionId] ?? null;
}
