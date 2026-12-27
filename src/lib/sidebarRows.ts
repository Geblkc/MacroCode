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
import { normalizeScope, scopeKey } from './workspaceScope';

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
 * Gruplanmış sidebar satırı — bir workspace başlığı + altındaki oturumlar.
 *
 * Sidebar artık **aktif tüm workspace'leri** listeler: her kapsam kendi grubudur.
 * Gruplama saf burada yapılır (React/store bağımlılığı yok); bileşen yalnız çizer.
 */
export interface SidebarWorkspaceGroup<T extends SidebarSession = SidebarSession> {
  /**
   * Kapsam kimliği: `scopeKey(scope)` sonucu (**karşılaştırma anahtarı**).
   *
   * React `key`'i, `labelsByScope` ve `activeScope` karşılaştırmaları bununla
   * yapılır. Windows sürücü yollarında küçük harfe indirilmiştir
   * (`C:/Proje` → `c:/proje`) — kökü geri yazmak için `root` kullanılmalı.
   */
  scope: string;
  /**
   * Yolun **orijinal** (kanonik ama büyük/küçük harfi korunmuş) biçimi.
   *
   * `switchWorkspace(root)` çağrıları bunu kullanır: kullanıcının seçtiği
   * `C:/Proje` yolu `c:/proje`'ye çevrilip geri yazılmaz. Genel kova `''`.
   */
  root: string;
  /** `scope` ile aynı (React `key`'i ve okunabilirlik için ikinci ad). */
  key: string;
  /**
   * Görünen ad: `labelsByScope` varsa o, yoksa yolun son parçası.
   * Genel kova (`''`) için `''` döner — çağıran i18n "genel" etiketini gösterir.
   */
  label: string;
  /** Gruptaki **aktif** (arşivsiz) oturumlar, `updatedAt` azalan. */
  sessions: T[];
  /** Bu grup açık (aktif) kapsam mı? */
  active: boolean;
  /** Grupta akış/ajan çalışıyor mu? */
  hasRunning: boolean;
  /** Grupta onay bekleyen çağrı sayısı (tüm oturumlar toplamı). */
  pendingApprovals: number;
  /** Grubun en yeni oturumunun `updatedAt`'i (sıralama/ipucu için). */
  updatedAt: number;
}

export interface GroupSessionsOptions {
  /** Açık (aktif) kapsam — grubun `active` bayrağı ve sırası bundan gelir. */
  activeScope?: string;
  /**
   * Kapsam anahtarı (`scopeKey`) → görünen ad. Workspace store'un `recent`
   * kayıtlarından ya da etiketten doldurulur; yoksa yolun son parçası kullanılır.
   */
  labelsByScope?: Readonly<Record<string, string>>;
  /** Oturum kimliği → akış/ajan çalışıyor mu (`streamingSessions` vb.). */
  running?: Readonly<Record<string, boolean | undefined>>;
  /** Oturum kimliği → bekleyen onay sayısı. */
  pending?: Readonly<Record<string, number | undefined>>;
  /**
   * Aktif kapsamın oturumu yoksa yine de grup açılsın mı? (Varsayılan `true`:
   * kullanıcı Sidebar'dan o klasörde ilk oturumu `+` ile açabilsin.)
   */
  includeEmptyActive?: boolean;
  /**
   * Klasörsüz (genel) kova her zaman görünsün mü? (Varsayılan `true`.)
   * Genel kova boşsa grup yine de başlık olarak çizilir; `+` ile oturum açılır.
   */
  includeGeneral?: boolean;
}

/**
 * Oturumları workspace gruplarına ayırır.
 *
 * Kurallar (hepsi saf, girdi mutasyona uğratılmaz):
 *  - Arşivli satırlar (`deletedAt` sayı) hiçbir gruba girmez.
 *  - Grup anahtarı `scopeKey(s.workspace)` → `/p/a/` ile `/p/a` aynı grup,
 *    Windows sürücü harfi büyüklüğü farkı ikinci grup açmaz.
 *  - Grup içi sıra: `updatedAt` azalan (en yeni üstte).
 *  - Grup sırası: **aktif kapsam ilk**, sonra diğer kapsamlar en yeni
 *    oturumlarına göre azalan, en sonda genel kova (`''`).
 *  - `includeEmptyActive` (varsayılan `true`): aktif kapsamın oturumu yoksa
 *    boş grupla görünür; `includeGeneral` (varsayılan `true`): genel kova
 *    boş olsa da görünür. Diğer boş kapsamlar (oturumu olmayan) **listelenmez**.
 */
export function groupSessionsByWorkspace<T extends SidebarSession>(
  sessions: readonly T[],
  opts: GroupSessionsOptions = {},
): SidebarWorkspaceGroup<T>[] {
  const activeKey = scopeKey(opts.activeScope ?? '');
  const includeEmptyActive = opts.includeEmptyActive !== false;
  const includeGeneral = opts.includeGeneral !== false;
  const labels = opts.labelsByScope ?? {};
  const running = opts.running ?? {};
  const pending = opts.pending ?? {};

  /** key → grup (oluşturma sırası Map'te korunur; sıralama sonra yapılır). */
  const byKey = new Map<string, SidebarWorkspaceGroup<T>>();
  const ensure = (scope: string): SidebarWorkspaceGroup<T> => {
    const key = scopeKey(scope);
    let g = byKey.get(key);
    if (!g) {
      // `root`: büyük/küçük harfi korunmuş kanonik yol (Windows `C:/Proje`).
      const root = normalizeScope(scope);
      const given = typeof labels[key] === 'string' ? labels[key].trim() : '';
      g = {
        scope: key,
        root,
        key,
        // Etiket: açık ad → yolun son parçası. Yolun orijinal biçiminden
        // türetilir; `C:/Proje` → `Proje` (küçük harfli anahtardan `proje` değil).
        label: given || projectLabel(undefined, root),
        sessions: [],
        active: key === activeKey,
        hasRunning: false,
        pendingApprovals: 0,
        updatedAt: 0,
      };
      byKey.set(key, g);
    }
    return g;
  };

  for (const s of sessions) {
    if (!s || typeof s !== 'object') continue;
    if (typeof s.deletedAt === 'number') continue;
    ensure(s.workspace).sessions.push(s);
  }

  // Aktif kapsam ve genel kova oturum olmasa da görünür (kullanıcı `+` ile
  // o alanda ilk oturumu açabilsin). Aktif kapsam **orijinal** biçimiyle
  // verilir: `root` büyük/küçük harfi korur (Windows `C:/Proje`).
  if (includeEmptyActive) ensure(opts.activeScope ?? '');
  if (includeGeneral) ensure('');

  const groups = [...byKey.values()];
  for (const g of groups) {
    g.sessions.sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
    g.updatedAt = g.sessions.reduce((max, s) => Math.max(max, s.updatedAt ?? 0), 0);
    // Arşivli satırlar düşürüldüğü için buradaki toplamlar yalnız aktif oturumlar.
    for (const s of g.sessions) {
      if (running[s.id]) g.hasRunning = true;
      const n = pending[s.id] ?? 0;
      if (n > 0) g.pendingApprovals += n;
    }
  }

  // Sıra: aktif ilk → diğerleri en yeni oturuma göre azalan → genel kova son.
  groups.sort((a, b) => {
    if (a.active !== b.active) return a.active ? -1 : 1;
    const aGeneral = a.key === '';
    const bGeneral = b.key === '';
    if (aGeneral !== bGeneral) return aGeneral ? 1 : -1;
    if (b.updatedAt !== a.updatedAt) return b.updatedAt - a.updatedAt;
    return a.key.localeCompare(b.key);
  });

  return groups;
}

/**
 * Gruplama için **çalışma/onay haritalarını** üretir (SAF).
 *
 * Sidebar üç ayrı store'a abone (streaming, agentActivity, bekleyen onaylar)
 * ama `groupSessionsByWorkspace` yalnız iki düz haritaya bakar. Bu yardımcı
 * birleştirmeyi saf tutar: bileşen yalnız çağırır, testler doğrudan dener.
 *
 * - `streaming`: `streamingSessions[sessionId] === true`
 * - `activities`: aktör aşaması olan her oturum **çalışıyor** sayılır
 * - `pending`: boş olmayan onay listesinin uzunluğu
 */
export function buildGroupActivityMaps(
  streaming: Readonly<Record<string, boolean | undefined>> | undefined,
  activities: Readonly<Record<string, unknown>> | undefined,
  pendingBySession: Readonly<Record<string, readonly unknown[] | undefined>> | undefined,
): { running: Record<string, boolean>; pending: Record<string, number> } {
  const running: Record<string, boolean> = {};
  if (streaming) {
    for (const [id, on] of Object.entries(streaming)) if (on) running[id] = true;
  }
  if (activities) {
    for (const id of Object.keys(activities)) running[id] = true;
  }
  const pending: Record<string, number> = {};
  if (pendingBySession) {
    for (const [id, list] of Object.entries(pendingBySession)) {
      if (Array.isArray(list) && list.length > 0) pending[id] = list.length;
    }
  }
  return { running, pending };
}

/**
 * Grupları görüntü sırasına göre düzleştirir (grup → grup içi sıra).
 *
 * `Ctrl+Tab` gezinmesi Sidebar'da görünen sırayı izlesin diye kullanılır:
 * klavye kullanıcısı listede gördüğü sırayla dolaşır.
 */
export function sessionsInGroupOrder<T extends SidebarSession>(
  groups: readonly SidebarWorkspaceGroup<T>[],
): T[] {
  const out: T[] = [];
  for (const g of groups) out.push(...g.sessions);
  return out;
}

/**
 * `Ctrl+Tab` / `Ctrl+Shift+Tab` için **sıradaki** oturum (SAF).
 *
 * Faz 4: Sidebar artık tüm workspace'leri gruplar hâlinde gösterdiği için
 * gezinme de o listeyi izler — sıra `groupSessionsByWorkspace` (+
 * `sessionsInGroupOrder`) ile birebir aynıdır. Önceki davranış yalnız açık
 * kapsamı dolaşıyordu; klavye kullanıcısı başka workspace'in oturumuna hiç
 * ulaşamıyordu.
 *
 * - Arşivli oturumlar hiçbir grupta yer almaz → atlanır.
 * - Aktif oturum listede yoksa (`-1`) baştan başlanır.
 * - Liste 2'den kısa ise `null` (gezinilecek bir şey yok).
 * - `backward`: `Ctrl+Shift+Tab` — ters yön, başta sona sarar.
 */
export function nextSessionInGroupOrder<T extends SidebarSession>(
  sessions: readonly T[],
  activeSessionId: string | null | undefined,
  activeScope: string,
  backward = false,
): T | null {
  const groups = groupSessionsByWorkspace(sessions, { activeScope });
  const available = sessionsInGroupOrder(groups);
  if (available.length < 2) return null;
  const idx = available.findIndex((s) => s.id === activeSessionId);
  const nextIdx = backward
    ? idx <= 0
      ? available.length - 1
      : idx - 1
    : idx === -1 || idx === available.length - 1
      ? 0
      : idx + 1;
  return available[nextIdx] ?? null;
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
