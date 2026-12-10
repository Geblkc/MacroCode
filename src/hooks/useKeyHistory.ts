import { useCallback } from 'react';
import { scopeKey } from '../lib/workspaceScope';
import { useWorkspaceStore } from '../store/workspace';

export interface HistoryState {
  items: string[];
  /** Sondan kacinci oge gosteriliyor; -1 = taslak (yeni girdi). */
  cursor: number;
  draft: string;
}

export const emptyHistory: HistoryState = { items: [], cursor: -1, draft: '' };

/**
 * Kapsam başına komut geçmişi.
 *
 * **Neden kapsamlı:** geçmiş, "bu klasörde daha önce ne çalıştırdım" sorusunun
 * cevabıdır. Tek ortak liste olsaydı A projesinde yazılan bir komut B
 * projesinde ↑ ile geri gelir, kullanıcı yanlış projede yanlış komutu
 * çalıştırabilirdi (`rm -rf build`, `npm run deploy`…). Ayrıca başka bir
 * müşterinin/projenin komutları keşif yoluyla sızardı.
 *
 * Bu yüzden her kapsam kendi `localStorage` anahtarını kullanır:
 *   `macrocode-keyhistory:<scopeKey>` (`''` = klasörsüz/genel kova)
 *
 * `scopeKey` kullanılır → `'/p/a/'` ile `'/p/a'` aynı anahtarı paylaşır ve
 * Windows sürücü yollarında harf farkı ikinci kayıt açmaz (bkz.
 * `lib/workspaceScope.ts` — tek doğruluk kaynağı orada).
 */

/** Kapsamsız (tek listeli) eski kayıt — bir kez devralınıp silinir. */
export const LEGACY_STORAGE_KEY = 'macrocode-keyhistory';

/** Kapsamlı anahtar öneki. */
export const STORAGE_KEY_PREFIX = 'macrocode-keyhistory:';

/** Kapsam → localStorage anahtarı (saf). */
export function storageKeyFor(scope: string): string {
  return `${STORAGE_KEY_PREFIX}${scopeKey(scope)}`;
}

/** localStorage'ın kullandığımız alt kümesi (testte fake'lenebilir). */
export interface HistoryStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** Varsa gerçek localStorage, yoksa `null` (SSR/test — sessizce geçilir). */
export function defaultHistoryStorage(): HistoryStorage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

/**
 * Ham localStorage kaydından geçmiş durumunu ayrıştırır (saf — test edilebilir).
 * Bozuk/uygunsuz kayıt → boş geçmiş (uygulama çökmez).
 */
export function parseStoredHistory(raw: string | null, limit = 50): HistoryState {
  if (!raw) return emptyHistory;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return emptyHistory;
    const items = parsed
      .filter((x): x is string => typeof x === 'string' && x.trim() !== '')
      .slice(-limit);
    return { items, cursor: -1, draft: '' };
  } catch {
    return emptyHistory;
  }
}

/** Geçmiş öğelerini kapsamın anahtarına kalıcı yazar (erişim yoksa sessiz geç). */
export function persistHistory(
  items: string[],
  scope: string,
  store?: HistoryStorage | null,
): void {
  try {
    const s = store === undefined ? defaultHistoryStorage() : store;
    if (s) s.setItem(storageKeyFor(scope), JSON.stringify(items));
  } catch {
    // kota dolu veya erişim engelli — sessizce geç.
  }
}

/**
 * Bir kapsamın geçmişini okur; **eski tek anahtarlı kaydı bir kez devralır**.
 *
 * Devralma kuralı: kapsamın kendi kaydı **yoksa** ve eski anahtar doluysa, eski
 * liste bu kapsama yazılır ve eski anahtar **silinir**. Böylece:
 *  - mevcut kullanıcı geçmişini kaybetmez (ilk açtığı klasör devralır),
 *  - aynı liste ikinci bir klasöre de kopyalanmaz (klasöre sızmaz).
 *
 * Kapsamın kaydı varsa (boş liste `[]` dahil) devralma YAPILMAZ — kullanıcı
 * o kapsamda geçmişi bilinçli olarak temizlemiş olabilir.
 */
export function loadScopedHistory(
  scope: string,
  limit = 50,
  store?: HistoryStorage | null,
): HistoryState {
  const s = store === undefined ? defaultHistoryStorage() : store;
  if (!s) return emptyHistory;
  try {
    const key = storageKeyFor(scope);
    const own = s.getItem(key);
    if (own !== null) return parseStoredHistory(own, limit);

    const legacy = s.getItem(LEGACY_STORAGE_KEY);
    if (legacy === null) return emptyHistory;

    const adopted = parseStoredHistory(legacy, limit);
    // Yalnız GERÇEKTEN öğe devralındıysa eski anahtara dokunulur. Bozuk
    // (`{bozuk`) veya boş kayıt `[]` olarak ayrışır; bunu "devralındı" sayıp
    // silmek, ileride ayrıştırıcı düzelirse kurtarılabilecek veriyi yok eder.
    if (adopted.items.length === 0) return adopted;

    try {
      s.setItem(key, JSON.stringify(adopted.items));
      s.removeItem(LEGACY_STORAGE_KEY);
    } catch {
      // Yazma başarısızsa eski anahtar yerinde kalır → sonraki okuma yeniden dener.
    }
    return adopted;
  } catch {
    return emptyHistory;
  }
}

/**
 * Süreç içi önbellek: kapsam anahtarı → geçmiş durumu.
 *
 * İlk erişimde localStorage'dan bir kez yüklenir; sonraki ↑↓ gezinmeleri
 * diskten okumaz. Kapsam değişince yeni anahtar geldiği için o kapsamın
 * kaydı (varsa) yeniden yüklenir.
 */
const shared = new Map<string, HistoryState>();

/**
 * Süreç içi önbelleği boşaltır. Üretimde kapsam değişimi için **gerekmez**
 * (anahtar değişince kayıt zaten ayrışır); testlerin ve `/reset` sonrası
 * durumun izole edilmesi için açıktır.
 */
export function clearHistoryCache(): void {
  shared.clear();
}

function historyFor(scope: string, limit: number): HistoryState {
  const key = storageKeyFor(scope);
  let state = shared.get(key);
  if (state === undefined) {
    state = loadScopedHistory(scope, limit);
    shared.set(key, state);
  }
  return state;
}

/** Store'daki açık klasörün kapsamı (`''` = genel kova). */
function activeScope(): string {
  try {
    return useWorkspaceStore.getState().root ?? '';
  } catch {
    return '';
  }
}

/**
 * **Yalnız açık kapsamın** geçmişini temizler (`/reset`).
 *
 * Diğer klasörlerin geçmişi korunur: `/reset` mevcut sohbeti sıfırlar, başka
 * bir projenin komut geçmişini silmek kullanıcının beklemediği bir kayıptır.
 */
export function resetKeyHistory(): void {
  const scope = activeScope();
  shared.set(storageKeyFor(scope), emptyHistory);
  persistHistory([], scope);
}

/** ↑↓ komut geçmişi (InputBar'da kullanilir). Son 50 öğe kapsam anahtarına yazılır. */
export function useKeyHistory(limit = 50) {
  // Kapsam değişince anahtar değişir → callback'ler yenilenir ve o kapsamın
  // geçmişi (yoksa legacy devralınarak) yüklenir.
  const scope = useWorkspaceStore((s) => s.root ?? '');
  const key = storageKeyFor(scope);

  // İlk erişimde yükle (mevcut tekil-önbellek deseninin kapsamlı sürümü).
  historyFor(scope, limit);

  const push = useCallback(
    (cmd: string) => {
      const state = historyFor(scope, limit);
      const next = historyPush(state, cmd, limit);
      shared.set(key, next);
      persistHistory(next.items, scope);
    },
    [key, limit, scope],
  );

  const move = useCallback(
    (dir: 'up' | 'down', current: string): string => {
      const state = historyFor(scope, limit);
      const result = historyMove(state, dir, current);
      shared.set(key, result.state);
      return result.value;
    },
    [key, limit, scope],
  );

  const reset = useCallback(() => resetKeyHistory(), []);

  return { push, move, reset };
}

/** Komutu gecmise ekler (bos ve art arda tekrarlar yok sayilir, son 50 tutulur). */
export function historyPush(state: HistoryState, cmd: string, limit = 50): HistoryState {
  const trimmed = cmd.trim();
  if (!trimmed) return state;
  if (state.items[state.items.length - 1] === trimmed) {
    return { items: state.items, cursor: -1, draft: '' };
  }
  const items = [...state.items, trimmed];
  while (items.length > limit) items.shift();
  return { items, cursor: -1, draft: '' };
}

export function historyMove(
  state: HistoryState,
  dir: 'up' | 'down',
  current: string,
): { state: HistoryState; value: string } {
  const { items, cursor } = state;
  if (items.length === 0) return { state, value: current };
  if (dir === 'up') {
    const base = cursor === -1 ? { ...state, draft: current } : state;
    const next = Math.min(cursor + 1, items.length - 1);
    return {
      state: { ...base, cursor: next },
      value: items[items.length - 1 - next],
    };
  }
  if (cursor === -1) return { state, value: current };
  const next = cursor - 1;
  return {
    state: { ...state, cursor: next },
    value: next === -1 ? state.draft : items[items.length - 1 - next],
  };
}
