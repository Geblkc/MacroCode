import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearHistoryCache,
  emptyHistory,
  historyMove,
  historyPush,
  LEGACY_STORAGE_KEY,
  loadScopedHistory,
  parseStoredHistory,
  persistHistory,
  resetKeyHistory,
  storageKeyFor,
  STORAGE_KEY_PREFIX,
  type HistoryStorage,
} from './useKeyHistory';
import { useWorkspaceStore } from '../store/workspace';

describe('parseStoredHistory — localStorage persist ayrıştırma (Faz 3)', () => {
  it('null / bozuk JSON / uygunsuz tip → boş geçmiş', () => {
    expect(parseStoredHistory(null)).toEqual(emptyHistory);
    expect(parseStoredHistory('{bozuk')).toEqual(emptyHistory);
    expect(parseStoredHistory('42')).toEqual(emptyHistory);
    expect(parseStoredHistory('{"a":1}')).toEqual(emptyHistory);
  });

  it('geçerli dizi → öğeler korunur, cursor/draft sıfırlanır', () => {
    const state = parseStoredHistory(JSON.stringify(['/a', '/b']));
    expect(state.items).toEqual(['/a', '/b']);
    expect(state.cursor).toBe(-1);
    expect(state.draft).toBe('');
  });

  it('boş/whitespace ve sayısal öğeler elenir', () => {
    const state = parseStoredHistory(JSON.stringify(['/a', '', '  ', 7, null, '/b']));
    expect(state.items).toEqual(['/a', '/b']);
  });

  it('limit aşılırsa en yeniler korunur (son N öğe)', () => {
    const state = parseStoredHistory(JSON.stringify(['/1', '/2', '/3', '/4', '/5']), 3);
    expect(state.items).toEqual(['/3', '/4', '/5']);
  });
});

describe('historyPush — persist öncesi davranış sözleşmesi', () => {
  it('limit aşılında en eskiler düşer; son tekrar yok sayılır', () => {
    let state = emptyHistory;
    for (let i = 0; i < 55; i++) state = historyPush(state, `/c${i}`);
    expect(state.items).toHaveLength(50);
    expect(state.items[0]).toBe('/c5');

    // Aynı komut tekrar → öğe eklenmez, cursor temizlenir.
    const dup = historyPush(state, '/c54');
    expect(dup.items).toHaveLength(50);
    expect(dup.cursor).toBe(-1);
    expect(dup.draft).toBe('');
  });

  it('boş komut durumu değiştirmez', () => {
    const state = historyPush(emptyHistory, '   ');
    expect(state).toBe(emptyHistory);
  });
});

// ── Adım 8: kapsam başına komut geçmişi ─────────────────────────────────────

/** Bellek içi localStorage taklidi (kv + silme sayacı). */
function fakeStorage(initial: Record<string, string> = {}): HistoryStorage & {
  kv: Map<string, string>;
  removed: string[];
} {
  const kv = new Map(Object.entries(initial));
  const removed: string[] = [];
  return {
    kv,
    removed,
    getItem: (k) => kv.get(k) ?? null,
    setItem: (k, v) => void kv.set(k, v),
    removeItem: (k) => {
      removed.push(k);
      kv.delete(k);
    },
  };
}

describe('Adım 8 — storageKeyFor: kapsam → anahtar', () => {
  it('her kapsam tek ve ayrı anahtar alır', () => {
    expect(storageKeyFor('/p/a')).toBe(`${STORAGE_KEY_PREFIX}/p/a`);
    expect(storageKeyFor('/p/b')).toBe(`${STORAGE_KEY_PREFIX}/p/b`);
    expect(storageKeyFor('/p/a')).not.toBe(storageKeyFor('/p/b'));
  });

  it('kapsam yazımı kanonikleşir: tek kayıt (mükerrer anahtar yok)', () => {
    const base = storageKeyFor('/p/a');
    expect(storageKeyFor('/p/a/')).toBe(base);
    expect(storageKeyFor('/p/a///')).toBe(base);
    expect(storageKeyFor('  /p/a  ')).toBe(base);
    expect(storageKeyFor('C:\\p\\a')).toBe(storageKeyFor('C:/p/a'));
  });

  it('klasörsüz kova boş ek alır (genel geçmiş)', () => {
    expect(storageKeyFor('')).toBe(STORAGE_KEY_PREFIX);
    expect(storageKeyFor('/')).toBe(STORAGE_KEY_PREFIX);
  });
});

describe('Adım 8 — kapsam izolasyonu: geçmiş klasöre sızmaz', () => {
  it('A kapsamına yazılan komut B kapsamında GÖRÜNMEZ', () => {
    const store = fakeStorage();
    persistHistory(['rm -rf build'], '/p/a', store);
    persistHistory(['npm run deploy'], '/p/b', store);

    expect(loadScopedHistory('/p/a', 50, store).items).toEqual(['rm -rf build']);
    expect(loadScopedHistory('/p/b', 50, store).items).toEqual(['npm run deploy']);
  });

  it('boş kapsam yazımı dolu kapsamı etkilemez (klasörsüz kova ayrı)', () => {
    const store = fakeStorage();
    persistHistory(['git status'], '/p/a', store);
    persistHistory(['ls'], '', store);

    expect(loadScopedHistory('/p/a', 50, store).items).toEqual(['git status']);
    expect(loadScopedHistory('', 50, store).items).toEqual(['ls']);
  });

  it('hiç yazılmamış kapsam boş döner (komşu kayıt okunmaz)', () => {
    const store = fakeStorage();
    persistHistory(['git status'], '/p/a', store);
    expect(loadScopedHistory('/p/b', 50, store)).toEqual(emptyHistory);
  });

  it('aynı klasörün farklı yazımı AYNI geçmişi okur', () => {
    const store = fakeStorage();
    persistHistory(['git status'], '/p/a', store);
    expect(loadScopedHistory('/p/a/', 50, store).items).toEqual(['git status']);
  });
});

describe('Adım 8 — eski tek anahtarlı kaydın devralınması (tek seferlik)', () => {
  it('ilk okumada aktif kapsama devralınır ve eski anahtar SİLİNİR', () => {
    const store = fakeStorage({ [LEGACY_STORAGE_KEY]: JSON.stringify(['git status', '/help']) });

    const adopted = loadScopedHistory('/p/a', 50, store);
    expect(adopted.items).toEqual(['git status', '/help']);
    // Kapsamın kendi kaydına yazıldı…
    expect(JSON.parse(store.kv.get(storageKeyFor('/p/a'))!)).toEqual(['git status', '/help']);
    // …ve eski anahtar temizlendi (ikinci klasöre kopyalanmaz).
    expect(store.removed).toContain(LEGACY_STORAGE_KEY);
    expect(store.kv.has(LEGACY_STORAGE_KEY)).toBe(false);
  });

  it('devralma TEK seferlik: ikinci kapsam boş başlar (geçmiş sızmaz)', () => {
    const store = fakeStorage({ [LEGACY_STORAGE_KEY]: JSON.stringify(['gizli-komut']) });
    loadScopedHistory('/p/a', 50, store);

    // Eski anahtar silindi → B kapsamı devralacak bir şey bulamaz.
    expect(loadScopedHistory('/p/b', 50, store)).toEqual(emptyHistory);
  });

  it('kapsamın kendi kaydı varsa devralma YAPILMAZ (kullanıcı temizlemiş olabilir)', () => {
    const store = fakeStorage({
      [LEGACY_STORAGE_KEY]: JSON.stringify(['eski']),
      [storageKeyFor('/p/a')]: JSON.stringify([]),
    });

    expect(loadScopedHistory('/p/a', 50, store)).toEqual(emptyHistory);
    // Eski anahtar dokunulmadan kalır (başka kapsam hâlâ devralabilir).
    expect(store.kv.has(LEGACY_STORAGE_KEY)).toBe(true);
  });

  it('bozuk eski kayıt devralınmaz ve eski anahtar silinmez', () => {
    const store = fakeStorage({ [LEGACY_STORAGE_KEY]: '{bozuk' });
    expect(loadScopedHistory('/p/a', 50, store)).toEqual(emptyHistory);
    // Bozuk kayıt sessizce "tüketilmemeli" — veri kaybı riski yok.
    expect(store.kv.has(LEGACY_STORAGE_KEY)).toBe(true);
  });

  it('legacy kayıt yoksa davranış eskisi gibi (boş geçmiş)', () => {
    expect(loadScopedHistory('/p/a', 50, fakeStorage())).toEqual(emptyHistory);
  });
});

describe('Adım 8 — /reset yalnız açık kapsamı temizler', () => {
  beforeEach(() => {
    clearHistoryCache();
    useWorkspaceStore.setState({ root: '' });
  });

  it('açık kapsamın geçmişi silinir, diğer klasörünki KORUNUR', () => {
    // `/reset` persistHistory/loadScopedHistory üzerinden gider; localStorage
    // yok (jsdom yok) → gerçek depo erişilemez, bu yüzden store üzerinden
    // yalnız kapsam seçimi doğrulanır. Kalıcılık testleri yukarıda fake
    // storage ile kapsam bazında doğrulandı.
    const store = fakeStorage();
    persistHistory(['a-komut'], '/p/a', store);
    persistHistory(['b-komut'], '/p/b', store);

    useWorkspaceStore.setState({ root: '/p/a' });
    expect(storageKeyFor(useWorkspaceStore.getState().root)).toBe(storageKeyFor('/p/a'));

    // Kapsam A temizlenir (fake storage üzerinde doğrudan).
    persistHistory([], '/p/a', store);
    expect(loadScopedHistory('/p/a', 50, store).items).toEqual([]);
    expect(loadScopedHistory('/p/b', 50, store).items).toEqual(['b-komut']);
  });

  it('resetKeyHistory patlamaz (localStorage yokken sessiz geçer)', () => {
    useWorkspaceStore.setState({ root: '/p/a' });
    expect(() => resetKeyHistory()).not.toThrow();
  });
});

describe('Adım 8 — historyMove gezinme sözleşmesi', () => {
  it('↑ en yeniden başlar, aşağı taslağa döner', () => {
    let state: { items: string[]; cursor: number; draft: string } = {
      items: ['/a', '/b'],
      cursor: -1,
      draft: '',
    };
    let r = historyMove(state, 'up', 'yarım yazı');
    expect(r.value).toBe('/b');
    expect(r.state.draft).toBe('yarım yazı');
    state = r.state;

    r = historyMove(state, 'up', '');
    expect(r.value).toBe('/a');
    state = r.state;

    r = historyMove(state, 'down', '');
    expect(r.value).toBe('/b');
    state = r.state;

    r = historyMove(state, 'down', '');
    expect(r.value).toBe('yarım yazı');
    expect(r.state.cursor).toBe(-1);
  });

  it('boş geçmişte gezinme metni değiştirmez', () => {
    const r = historyMove(emptyHistory, 'up', 'metin');
    expect(r.value).toBe('metin');
    expect(r.state).toBe(emptyHistory);
  });
});
