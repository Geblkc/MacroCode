/**
 * Faz 2 — hafif oturum özeti (sidebar / geçmiş listeleri için).
 *
 * Sidebar yalnızca kimlik, ad, mesaj sayısı, model ve mod gösterir; tam
 * `Session` nesnesine (mesaj içerikleri, tool çıktıları, görseller) abone
 * olmak her streaming deltasında tüm listeyi yeniden hesaplatıyordu.
 *
 * - Özet nesneleri oturum kimliği başına önbelleklenir ve **görünen alanlar**
 *   değişmedikçe aynı referans döner.
 * - `updatedAt` dakikaya yuvarlanır (gösterim zaten saat:dakika); böylece
 *   akış sırasında saniye saniye değişen zaman damgası listeyi titretmez.
 * - `useShallow` ile özet dizisi referansı değil elemanları karşılaştırılır.
 */
import { useShallow } from 'zustand/react/shallow';
import type { AgentMode, Session } from '../types';
import { useSessionStore } from './session';
import { filterByScope, scopeKey, scopeOfSession } from '../lib/workspaceScope';
import { sessionMessageCountOf } from '../lib/sessionArchive';

export interface SessionSummary {
  id: string;
  name: string;
  deletedAt?: number;
  /** Dakika kovasına yuvarlanmış güncelleme zamanı. */
  updatedAt: number;
  model: string;
  agentMode?: AgentMode;
  messageCount: number;
  /**
   * Oturumun workspace kapsamı (`''` = genel kova).
   *
   * Özete dahil: Sidebar kapsam rozetini ve "başka klasörde" filtresini
   * yalnız özetten çizebilsin diye (tam `Session`'a abone olunmaz).
   * Görünen bir alan olduğu için önbellek anahtarının parçasıdır.
   */
  workspace: string;
}

const MINUTE = 60_000;

const cache = new Map<string, SessionSummary>();

function bucket(ts: number | undefined): number {
  if (!ts || ts <= 0) return 0;
  return Math.floor(ts / MINUTE) * MINUTE;
}

export function summarizeSession(s: Session): SessionSummary {
  const updatedAt = bucket(s.updatedAt);
  const model = s.model || '';
  // Faz 11 (P2-13): arşiv stub'ında mesaj dizisi boştur → saklanan sayı kullanılır.
  const messageCount = sessionMessageCountOf(s);
  const workspace = scopeOfSession(s);
  const prev = cache.get(s.id);
  if (
    prev &&
    prev.name === s.name &&
    prev.deletedAt === s.deletedAt &&
    prev.updatedAt === updatedAt &&
    prev.model === model &&
    prev.agentMode === s.agentMode &&
    prev.messageCount === messageCount &&
    prev.workspace === workspace
  ) {
    return prev;
  }
  const next: SessionSummary = {
    id: s.id,
    name: s.name,
    ...(s.deletedAt !== undefined ? { deletedAt: s.deletedAt } : {}),
    updatedAt,
    model,
    ...(s.agentMode ? { agentMode: s.agentMode } : {}),
    messageCount,
    workspace,
  };
  cache.set(s.id, next);
  return next;
}

/**
 * Oturumları özete çevirir; `scope` verilirse **yalnız o kapsamdakiler**
 * döner (arşiv durumu korunur — süzme çağırana bırakılır).
 *
 * `scope` verilmezse davranış eskisiyle aynıdır (tüm oturumlar, sıra korunur):
 * geriye dönük uyumlu.
 */
export function selectSessionSummaries(sessions: Session[], scope?: string): SessionSummary[] {
  // Silinmiş oturumların önbellek kayıtları birikmesin (nadir, küçük).
  if (cache.size > sessions.length + 64) {
    const live = new Set(sessions.map((s) => s.id));
    for (const id of cache.keys()) if (!live.has(id)) cache.delete(id);
  }
  const source =
    typeof scope === 'string'
      ? filterByScope(sessions, scope, { includeArchived: true })
      : sessions;
  return source.map(summarizeSession);
}

/**
 * Özet listesini kapsama göre süzer (SAF, sıra korunur).
 *
 * Sidebar artık **yalnız açık klasörün** sohbetlerini listeler; başka
 * klasörün sohbeti o alana sızmaz. `SessionSummary.workspace` zaten kanonik
 * kapsamı taşıdığı için tam `Session` nesnesine abone olmak gerekmez.
 *
 * Arşiv süzmesi **çağıranın** işidir (Sidebar önce arşivi atar): bu yardımcı
 * yalnız kapsam karşılaştırması yapar.
 *
 * `pinnedId` — **aktif oturum sabitlemesi**: kullanıcı Oturum geçmişinden
 * kapsam dışı bir sohbeti açtığında (ör. klasörsüz eski kayıt) o sohbet
 * Sidebar'da görünmeye devam eder; aksi halde chat gövdesinde açık ama listede
 * olmayan bir sohbet kalırdı ("neredeyim?" hissi). Kapsam geçişi aktif oturumu
 * zaten kapsama taşıdığı için bu istisna normal akışta devreye girmez.
 */
export function selectSummariesInScope(
  summaries: readonly SessionSummary[],
  scope: string,
  pinnedId?: string | null,
): SessionSummary[] {
  const key = scopeKey(scope);
  return summaries.filter(
    (s) => scopeKey(s.workspace) === key || (!!pinnedId && s.id === pinnedId),
  );
}

/**
 * Klasörsüz (genel kova) oturumlar — Sidebar'da ayrı grup olarak görünür.
 *
 * Eski kayıtlarda `workspace` alanı yoktur; bunlar hiçbir klasöre damgalı
 * olmadığı için açık klasör ne olursa olsun erişilebilir kalır. Başka
 * klasörün damgalı oturumları bu kümeye **girmez**. Arşiv süzmesi çağıranın
 * işidir (`selectSummariesInScope` ile aynı sözleşme).
 */
export function selectGeneralSummaries(
  summaries: readonly SessionSummary[],
  excludeIds?: ReadonlySet<string>,
): SessionSummary[] {
  return summaries.filter(
    (s) => scopeKey(s.workspace) === '' && !(excludeIds && excludeIds.has(s.id)),
  );
}

/**
 * Başka klasöre damgalı (arşivsiz) oturum sayısı — Sidebar ipucu için.
 *
 * Klasörsüz oturumlar **sayılmaz**: onlar artık Sidebar'da "Genel" grubunda
 * görünür; ipucu yalnız gerçekten gizlenen damgalı yabancı oturumları bildirir.
 * Özetlerden hesaplanır: Sidebar zaten özete abone, ek bir store aboneliği açılmaz.
 */
export function countOutside(summaries: readonly SessionSummary[], scope: string): number {
  const key = scopeKey(scope);
  let n = 0;
  for (const s of summaries) {
    if (typeof s.deletedAt === 'number') continue;
    const k = scopeKey(s.workspace);
    if (k !== '' && k !== key) n += 1;
  }
  return n;
}

/**
 * Sidebar'ın abone olduğu dar seçici.
 *
 * `scope` verilmezse tüm özetler döner (Sidebar o zaman kendi rozetini
 * `summary.workspace` üzerinden çizer ve süzmez; bkz. karar 1a: gizleme yok).
 */
export function useSessionSummaries(scope?: string): SessionSummary[] {
  return useSessionStore(useShallow((s) => selectSessionSummaries(s.sessions, scope)));
}

/** Test temizliği. */
export function __resetSessionSummaryCache(): void {
  cache.clear();
}
