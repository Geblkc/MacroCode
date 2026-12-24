/**
 * Sidebar satır mantığı — **saf** yardımcılar (React/store bağımlılığı yok).
 *
 * Sidebar'ın yeni düzeni tek satırda proje adı + altında **yalnız aktif
 * oturumların isimleri**. Bu modül "hangi satır görünür, hangi sırada, proje
 * adı nasıl yazılır" sorularının tek cevabıdır: bileşen yalnız çizer.
 *
 * Arşivli satırlar listede **görünmez** (ürün kararı: liste yalnız aktif
 * sohbetlere sadeleşti). Arşivden geri yükleme ve kalıcı silme Oturum
 * geçmişi panelindedir; Sidebar'daki `⋯` menüsünden arşivlemek hâlâ
 * mümkündür (satır listeden düşer, veri korunur).
 */
import { scopeKey } from './workspaceScope';

export interface SidebarSession {
  id: string;
  name: string;
  updatedAt: number;
  deletedAt?: number;
  workspace: string;
}

/**
 * Açık projenin **aktif** oturumları, en yeni `updatedAt` üstte.
 *
 * - Arşivli satırlar (`deletedAt` sayı) düşürülür.
 * - Başka klasöre damgalı oturumlar sızmaz (kapsam karşılaştırması kanonik
 *   `scopeKey` üzerinden: `/p/a/` ile `/p/a` aynı klasördür).
 * - `pinnedId`: o an ekranda açık olan oturum — kapsam dışından geldiyse
 *   (kaçış kapısı / genel kova) listede kalır; aksi halde chat gövdesinde
 *   açık ama listede olmayan bir sohbet olurdu ("neredeyim?" hissi).
 *
 * Girdi dizisi **mutasyona uğratılmaz**; yeni dizi döner.
 */
export function activeSessionsOfProject(
  sessions: readonly SidebarSession[],
  scope: string,
  pinnedId?: string | null,
): SidebarSession[] {
  const key = scopeKey(scope);
  const out: SidebarSession[] = [];
  for (const s of sessions) {
    if (!s || typeof s !== 'object') continue;
    if (typeof s.deletedAt === 'number') continue;
    const same = scopeKey(s.workspace) === key;
    const pinned = !!pinnedId && s.id === pinnedId;
    // Tek koşul: kapsam içi YA DA ekranda açık. Sabitlenen kimlik kapsam
    // içindeyse zaten bir kez gelir → mükerrer satır yok.
    if (!same && !pinned) continue;
    out.push(s);
  }
  return out.sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
}

/**
 * Proje adı: kullanıcının verdiği etiket varsa o, yoksa yolun son parçası.
 *
 * Sidebar başlığındaki tek satır — yol uzunsa kenar çubuğuna sığmaz; son
 * parça (`labelOfRoot` ile aynı kural) hem kısa hem tanıdıktır.
 * Her ikisi de boşsa `''` döner: çağıran i18n'in "genel" etiketini gösterir.
 */
export function projectLabel(label: string | undefined, root: string): string {
  const given = typeof label === 'string' ? label.trim() : '';
  if (given) return given;
  const raw = typeof root === 'string' ? root.trim() : '';
  if (!raw) return '';
  // Sondaki ayraçları at, hem `/` hem `\` için son parçayı al.
  const parts = raw.replace(/[\\/]+$/, '').split(/[\\/]/);
  return parts[parts.length - 1] ?? '';
}
