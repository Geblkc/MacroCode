/**
 * Workspace kapsamı (scope) — sohbetlerin hangi proje klasörüne ait olduğunu
 * belirleyen **saf çekirdek**.
 *
 * Amaç: bir klasörde çalışırken yalnız o klasöre ait sohbetler listelenir;
 * başka bir klasörün sohbetleri o alana sızmaz. Kapsam, oturum kaydındaki
 * `Session.workspace` alanında taşınır (`src/types/index.ts`).
 *
 * Tasarım kuralları:
 *  - **Saf ve React'siz**: store/React/i18n bağımlılığı YOK. Tek bağımlılık
 *    `normalizeRoot` (lib/workspace) — yol normalizasyonunun **tek doğruluk
 *    kaynağı** korunur (burada kopyalanmaz). Böylece store katmanı bu modüle
 *    bağlanabilir, tersi olmaz (lib → store yasağı korunur).
 *  - Tüm fonksiyonlar determinist ve yan etkisizdir → doğrudan test edilir.
 *  - **Kapsam filtresi yalnızca GÖRÜNÜM içindir.** Kalıcılık katmanı
 *    (`db.saveSessionsToDb`) her zaman **tüm** oturumları yazar; buradan
 *    filtrelenmiş bir liste oraya verilirse diğer klasörlerin sohbetleri
 *    silinir (Rust `db_save_sessions` listede olmayan satırları siler).
 *  - **Klasörsüz kova** (`UNSCOPED = ''`): `workspace` alanı olmayan eski
 *    kayıtlar buraya düşer. Otomatik damgalama YAPILMAZ — kullanıcı geçmiş
 *    panelinden elle taşır (veri gizlenmez, sessizce başka klasöre yazılmaz).
 */
import type { Session } from '../types';
import { normalizeRoot } from './workspace';

/**
 * Klasörsüz (genel) kova.
 *
 * `workspace` alanı boş/eksik olan oturumlar burada toplanır. Workspace
 * kullanmayan bir kullanıcıda **tüm** oturumlar buradadır → kapsam özelliği
 * açıkken de mevcut davranış birebir korunur.
 */
export const UNSCOPED = '';

/**
 * Ham `workspace` değerini kanonik kapsam dizesine çevirir.
 *
 * - Ters eğik çizgi → düz eğik, sondaki ayraçlar silinir (bkz. `normalizeRoot`).
 * - Boşluk/boş/`'/'`/string olmayan değer → `UNSCOPED`.
 *
 * Not: `'/'` (dosya sistemi kökü) zaten workspace olarak seçilemiyor
 * (`rootForbidCode`); yine de buraya düşerse `UNSCOPED`'a indirilir —
 * kök yol hiçbir zaman gerçek bir proje kapsamı sayılmaz.
 */
export function normalizeScope(raw?: string | null): string {
  if (typeof raw !== 'string') return UNSCOPED;
  const p = normalizeRoot(raw);
  if (!p || p === '/') return UNSCOPED;
  return p;
}

/**
 * Karşılaştırma anahtarı.
 *
 * Windows sürücü yolları (`C:/Proje`, `c:/proje`) aynı klasöre işaret eder;
 * harf büyüklüğü farkı yüzünden iki ayrı kapsam açılmaması için bu yollar
 * tamamen küçük harfe indirilir. Unix yolları **olduğu gibi** bırakılır
 * (Linux'ta `Proje` ile `proje` farklı dizinlerdir — varsayım yapmıyoruz).
 */
export function scopeKey(scope: string): string {
  const s = normalizeScope(scope);
  if (!s) return UNSCOPED;
  if (/^[a-zA-Z]:(?:\/|$)/.test(s)) return s.toLowerCase();
  return s;
}

/** İki kapsam aynı klasörü mü gösteriyor? */
export function sameScope(a: string, b: string): boolean {
  return scopeKey(a) === scopeKey(b);
}

/** Kapsam klasörsüz (genel) kova mı? */
export function isUnscoped(scope: string): boolean {
  return scopeKey(scope) === UNSCOPED;
}

/**
 * Oturumun kapsamı. Alan eksik/bozuksa `UNSCOPED` döner (eski kayıtlar,
 * içe aktarılmış yedekler veya elle bozulmuş JSON).
 */
export function scopeOfSession(session: { workspace?: string } | null | undefined): string {
  if (!session || typeof session !== 'object') return UNSCOPED;
  return normalizeScope((session as { workspace?: string }).workspace);
}

/** Oturum verilen kapsama mı ait? */
export function isInScope(
  session: { workspace?: string } | null | undefined,
  scope: string,
): boolean {
  return sameScope(scopeOfSession(session), scope);
}

export interface ScopeFilterOptions {
  /**
   * Arşivlenmiş (`deletedAt`) oturumlar da dönsün mü?
   * Varsayılan `false`: sidebar/agent listesi arşivi göstermez
   * (`store/session.ts → isSessionArchived` ile aynı kural — tek satırlık
   * kontrol bilinçli olarak burada tekrarlanır, lib → store importu yapılmaz).
   */
  includeArchived?: boolean;
}

/**
 * Verilen kapsamdaki oturumları süzer (sıra korunur).
 *
 * Bozuk (nesne olmayan) elemanlar sessizce atlanır — kalıcılıktan gelen
 * beklenmedik kayıtlar listeyi patlatmamalı.
 */
export function filterByScope(
  sessions: readonly Session[],
  scope: string,
  opts: ScopeFilterOptions = {},
): Session[] {
  const key = scopeKey(scope);
  const keepArchived = opts.includeArchived === true;
  const out: Session[] = [];
  for (const s of sessions) {
    if (!s || typeof s !== 'object') continue;
    if (!keepArchived && typeof s.deletedAt === 'number') continue;
    if (scopeKey(scopeOfSession(s)) === key) out.push(s);
  }
  return out;
}

/**
 * Bir kapsam için gösterilecek oturum kimliğini seçer.
 *
 * Sıra: hatırlanan kimlik (kapsamda ve arşivsiz ise) → en yeni `updatedAt` →
 * `null`. **Oturum oluşturmaz**: kapsamda hiç sohbet yoksa çağıran taraf
 * (App boot) kendi kararını verir.
 */
export function pickActiveForScope(
  sessions: readonly Session[],
  scope: string,
  remembered?: string | null,
): string | null {
  const inScope = filterByScope(sessions, scope);
  if (inScope.length === 0) return null;
  if (typeof remembered === 'string' && remembered) {
    if (inScope.some((s) => s.id === remembered)) return remembered;
  }
  let best = inScope[0]!;
  for (const s of inScope) {
    if ((s.updatedAt ?? 0) > (best.updatedAt ?? 0)) best = s;
  }
  return best.id;
}

/**
 * Bir oturumun çalıştırılması için kapsam kapısı.
 *
 * Oturum kendi kapsamına damgalanmıştır; açık klasör farklıysa o sohbetin
 * araçları **yanlış klasörde** çalışırdı (`workspaceRoot` canlı kökten gelir).
 * Bu yüzden çalıştırma reddedilir ve kullanıcı bilgilendirilir (karar 1a:
 * sohbet gizlenmez, yalnız çalıştırılmaz — geçmişten taşınabilir).
 *
 * Klasörsüz (eski) sohbetler **engellenmez**: kapsamları boş olduğu için
 * "yanlış klasör" iddiası kurulamaz; mevcut davranış korunur.
 */
export function sessionScopeBlockReason(
  session: { workspace?: string } | null | undefined,
  activeScope: string,
): 'mismatch' | null {
  const s = scopeOfSession(session);
  if (!s) return null;
  return sameScope(s, activeScope) ? null : 'mismatch';
}

/**
 * Bir oturumun koşu kökü (SAF).
 *
 * **Kapsam kapısının yerini alan kural** (çok-köklü çalışma): koşu artık açık
 * klasörün kökünü değil **oturumun kendi kapsamını** kullanır. Kapsamı boş
 * (klasörsüz/eski kayıt) olan oturumlar bugünkü gibi canlı açık kökle çalışır.
 *
 * Oturumun kapsamı `normalizeScope` ile kanonikleştirilir → `/p/a/` ile `/p/a`
 * aynı köktür. `activeRoot` de kanonikleştirilir (`normalizeRoot`).
 *
 * Boş dönerse (`''`): ne oturumun kapsamı ne de açık kök var → tur başlatılamaz
 * (çağıran `agent.noWorkspace` mesajını gösterir).
 */
export function runRootForSession(
  session: { workspace?: string } | null | undefined,
  activeRoot: string | null | undefined,
): string {
  const scope = scopeOfSession(session);
  if (scope) return scope;
  // `normalizeScope` (yalnız `normalizeRoot` değil): dosya sistemi kökü `'/'`
  // de `UNSCOPED`'a iner — `/` workspace olarak seçilemez (`rootForbidCode`),
  // ama elle bozulmuş bir ayardan gelirse koşu `'/'` kökünde başlamasın.
  return normalizeScope(typeof activeRoot === 'string' ? activeRoot : '');
}

/** Kapsam geçişini engelleyen durum. */
export type ScopeSwitchBlock = 'pending' | 'streaming';

export interface ScopeSwitchState {
  /** Herhangi bir oturumda agent/akış çalışıyor mu? */
  streaming: boolean;
  /** Yanıt bekleyen onay sayısı (tüm oturumlar). */
  pendingApprovals: number;
}

/**
 * **Karar 3** — kapsam geçiş kilidi (SAF).
 *
 * Çalışan bir iş varken klasör değiştirmek, o işin kökünü ayağının altından
 * çeker: yamalar yeni klasöre yazılır, onay kartı yanlış projeye uygulanır.
 * Bu yüzden geçiş reddedilir; kullanıcı önce durdurur/yanıtlar.
 *
 * Sıra bilinçli olarak `pending` → `streaming`: onay bekleyen bir iş aynı
 * zamanda "akıyor" göründüğü için kullanıcıya en eyleme dönük engel önce
 * adlandırılır.
 */
export function scopeSwitchBlock(state: ScopeSwitchState): ScopeSwitchBlock | null {
  if (state.pendingApprovals > 0) return 'pending';
  if (state.streaming) return 'streaming';
  return null;
}

/**
 * Verilen kapsamın **dışında** kalan arşivsiz oturum sayısı.
 *
 * Sidebar'daki "N sohbet başka klasörde" ipucunu besler: kullanıcı sohbetin
 * kaybolduğunu değil, başka bir alanda durduğunu görür (karar 1a: gizleme yok).
 * Klasörsüz oturumlar sayılmaz — Sidebar'da "Genel" grubunda görünürler.
 */
export function countOutsideScope(sessions: readonly Session[], scope: string): number {
  const key = scopeKey(scope);
  let count = 0;
  for (const s of sessions) {
    if (!s || typeof s !== 'object') continue;
    if (typeof s.deletedAt === 'number') continue;
    const k = scopeKey(scopeOfSession(s));
    if (k !== '' && k !== key) count += 1;
  }
  return count;
}
