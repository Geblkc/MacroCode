import { describe, expect, it } from 'vitest';
import type { Session } from '../types';
import {
  UNSCOPED,
  countOutsideScope,
  filterByScope,
  isInScope,
  isUnscoped,
  normalizeScope,
  pickActiveForScope,
  sameScope,
  scopeKey,
  scopeOfSession,
  scopeSwitchBlock,
  sessionScopeBlockReason,
  runRootForSession,
} from './workspaceScope';

/** Test oturumu — görünen alanlar dışında tam `Session` (tip güvenli). */
function session(over: Partial<Session> & { id: string }): Session {
  return {
    name: over.id,
    createdAt: 0,
    updatedAt: 0,
    messages: [],
    provider: 'anthropic',
    model: 'claude',
    systemPrompt: '',
    ...over,
  } as Session;
}

describe('normalizeScope — kanonik kapsam dizesi', () => {
  it('ters eğik çizgiyi düzleştirir ve sondaki ayraçları siler', () => {
    expect(normalizeScope('/home/user/proje')).toBe('/home/user/proje');
    expect(normalizeScope('/home/user/proje/')).toBe('/home/user/proje');
    expect(normalizeScope('/home/user/proje///')).toBe('/home/user/proje');
    expect(normalizeScope('C:\\Users\\k\\proje')).toBe('C:/Users/k/proje');
    expect(normalizeScope('  /home/user/proje  ')).toBe('/home/user/proje');
  });

  it('boş/bozuk değerleri klasörsüz kovaya indirir', () => {
    expect(normalizeScope('')).toBe(UNSCOPED);
    expect(normalizeScope('   ')).toBe(UNSCOPED);
    expect(normalizeScope('/')).toBe(UNSCOPED);
    // Bozuk JSON'dan gelen değerler: kapsam uydurulmaz.
    expect(normalizeScope(undefined)).toBe(UNSCOPED);
    expect(normalizeScope(null)).toBe(UNSCOPED);
    expect(normalizeScope(42 as unknown as string)).toBe(UNSCOPED);
    expect(normalizeScope({} as unknown as string)).toBe(UNSCOPED);
  });

  it('UNSCOPED sabiti boş dizedir (eski kayıtların doğal kovası)', () => {
    // `workspace` alanı olmayan tüm oturumlar buraya düşer.
    expect(UNSCOPED).toBe('');
  });

  it('idempotenttir', () => {
    for (const raw of ['/a/b/', 'C:\\x\\y', '', '/', ' /z ']) {
      const once = normalizeScope(raw);
      expect(normalizeScope(once)).toBe(once);
    }
  });
});

describe('scopeKey — karşılaştırma anahtarı', () => {
  it('Windows sürücü yollarında harf büyüklüğünü eşitler', () => {
    expect(scopeKey('C:/Proje')).toBe(scopeKey('c:/proje'));
    expect(scopeKey('C:\\Proje\\')).toBe('c:/proje');
  });

  it('Unix yollarında büyük/küçük harfe DOKUNMAZ', () => {
    // Linux'ta `/Proje` ile `/proje` farklı dizinlerdir — varsayım yapılmaz.
    expect(scopeKey('/home/user/Proje')).not.toBe(scopeKey('/home/user/proje'));
  });

  it('klasörsüz kovanın anahtarı boş dizedir', () => {
    expect(scopeKey('')).toBe(UNSCOPED);
    expect(scopeKey('/')).toBe(UNSCOPED);
  });
});

describe('sameScope / isUnscoped', () => {
  it('ayraç ve sürücü harfi farkını aynı kapsam sayar', () => {
    expect(sameScope('/p/a/', '/p/a')).toBe(true);
    expect(sameScope('C:/P', 'c:/p/')).toBe(true);
    expect(sameScope('/p/a', '/p/b')).toBe(false);
    expect(sameScope('', '/')).toBe(true);
  });

  it('klasörsüz kovayı tanır', () => {
    expect(isUnscoped('')).toBe(true);
    expect(isUnscoped('/')).toBe(true);
    expect(isUnscoped('/proje')).toBe(false);
  });
});

describe('scopeOfSession / isInScope', () => {
  it('alanı olmayan oturum klasörsüzdür', () => {
    expect(scopeOfSession(session({ id: 'a' }))).toBe(UNSCOPED);
    expect(scopeOfSession(null)).toBe(UNSCOPED);
    expect(scopeOfSession(undefined)).toBe(UNSCOPED);
  });

  it('alan değerini normalize eder', () => {
    expect(scopeOfSession({ workspace: '/p/a/' })).toBe('/p/a');
    expect(scopeOfSession({ workspace: '' })).toBe(UNSCOPED);
  });

  it('kapsam üyeliğini normalize ederek karşılaştırır', () => {
    const s = session({ id: 'a', workspace: '/p/a/' });
    expect(isInScope(s, '/p/a')).toBe(true);
    expect(isInScope(s, '/p/b')).toBe(false);
    // Alanı olmayan oturum yalnız klasörsüz kovaya aittir.
    expect(isInScope(session({ id: 'b' }), '')).toBe(true);
    expect(isInScope(session({ id: 'b' }), '/p/a')).toBe(false);
  });
});

describe('filterByScope — görünüm filtresi', () => {
  const list = [
    session({ id: 'a1', workspace: '/p/a', updatedAt: 10 }),
    session({ id: 'b1', workspace: '/p/b', updatedAt: 20 }),
    session({ id: 'a2', workspace: '/p/a/', updatedAt: 30 }),
    session({ id: 'genel', updatedAt: 40 }),
    session({ id: 'arsiv', workspace: '/p/a', updatedAt: 50, deletedAt: 60 }),
  ];

  it('yalnız o kapsamdaki oturumları döndürür (normalize ederek)', () => {
    expect(filterByScope(list, '/p/a').map((s) => s.id)).toEqual(['a1', 'a2']);
  });

  it('arşivlenmiş oturumları varsayılan olarak gizler', () => {
    expect(filterByScope(list, '/p/a').some((s) => s.id === 'arsiv')).toBe(false);
    expect(filterByScope(list, '/p/a', { includeArchived: true }).map((s) => s.id)).toEqual([
      'a1',
      'a2',
      'arsiv',
    ]);
  });

  it('klasörsüz kova yalnız alansız oturumları verir', () => {
    expect(filterByScope(list, '').map((s) => s.id)).toEqual(['genel']);
  });

  it('sırayı korur (çağıran sıralamayı kendi yapar)', () => {
    expect(filterByScope(list, '/p/b').map((s) => s.id)).toEqual(['b1']);
  });

  it('eşleşme yoksa boş dizi döner', () => {
    expect(filterByScope(list, '/p/yok')).toEqual([]);
  });

  it('bozuk elemanları patlamadan atlar', () => {
    const broken = [null as unknown as Session, { id: 'x', workspace: '/p/a' } as Session];
    expect(filterByScope(broken, '/p/a').map((s) => s.id)).toEqual(['x']);
  });

  it('girdi dizisini mutasyona uğratmaz', () => {
    const input = [...list];
    filterByScope(input, '/p/a');
    expect(input).toHaveLength(list.length);
  });
});

describe('pickActiveForScope — kapsam başına aktif oturum', () => {
  const list = [
    session({ id: 'a1', workspace: '/p/a', updatedAt: 10 }),
    session({ id: 'a2', workspace: '/p/a', updatedAt: 30 }),
    session({ id: 'b1', workspace: '/p/b', updatedAt: 99 }),
  ];

  it('hatırlanan kimlik kapsamdaysa onu seçer', () => {
    expect(pickActiveForScope(list, '/p/a', 'a1')).toBe('a1');
  });

  it('hatırlanan kimlik geçersizse en yeni oturuma düşer', () => {
    expect(pickActiveForScope(list, '/p/a', 'b1')).toBe('a2');
    expect(pickActiveForScope(list, '/p/a', 'yok')).toBe('a2');
    expect(pickActiveForScope(list, '/p/a')).toBe('a2');
  });

  it('hatırlanan kimlik arşivlenmişse seçilmez', () => {
    const withArchived = [
      ...list,
      session({ id: 'eski', workspace: '/p/a', updatedAt: 500, deletedAt: 900 }),
    ];
    expect(pickActiveForScope(withArchived, '/p/a', 'eski')).toBe('a2');
  });

  it('kapsamda hiç oturum yoksa null döner (oturum OLUŞTURMAZ)', () => {
    expect(pickActiveForScope(list, '/p/yok')).toBeNull();
    expect(pickActiveForScope([], '/p/a')).toBeNull();
  });

  it('oturumları mutasyona uğratmaz', () => {
    const snapshot = JSON.stringify(list);
    pickActiveForScope(list, '/p/a');
    expect(JSON.stringify(list)).toBe(snapshot);
  });
});

describe('countOutsideScope — "başka klasörde N sohbet" ipucu', () => {
  const list = [
    session({ id: 'a1', workspace: '/p/a' }),
    session({ id: 'a2', workspace: '/p/a' }),
    session({ id: 'b1', workspace: '/p/b' }),
    session({ id: 'genel' }),
    session({ id: 'arsiv', workspace: '/p/b', deletedAt: 5 }),
  ];

  it('kapsam dışındaki arşivsiz oturumları sayar (klasörsüz hariç)', () => {
    // /p/a dışında damgalı yalnız b1; 'genel' Sidebar'da görünür, arşiv sayılmaz.
    expect(countOutsideScope(list, '/p/a')).toBe(1);
  });

  it('kapsam dışında hiç oturum yoksa 0 döner', () => {
    expect(countOutsideScope([session({ id: 'a', workspace: '/p/a' })], '/p/a')).toBe(0);
  });

  it('klasörsüz kovada diğer kapsamların tamamını sayar', () => {
    // '' kovasında yalnız 'genel' var → dışarıda 3 arşivsiz oturum.
    expect(countOutsideScope(list, '')).toBe(3);
  });
});

describe('sessionScopeBlockReason — çalıştırma kapısı', () => {
  it('aynı kapsamdaki oturum çalışabilir', () => {
    expect(sessionScopeBlockReason(session({ id: 'a', workspace: '/p/a/' }), '/p/a')).toBeNull();
  });

  it('başka kapsamdaki oturum çalıştırılmaz', () => {
    expect(sessionScopeBlockReason(session({ id: 'b', workspace: '/p/b' }), '/p/a')).toBe(
      'mismatch',
    );
  });

  it('klasörsüz (eski) sohbetler engellenmez', () => {
    expect(sessionScopeBlockReason(session({ id: 'genel' }), '/p/a')).toBeNull();
    expect(sessionScopeBlockReason(null, '/p/a')).toBeNull();
  });

  it('Windows sürücü harfi farkını uyuşmazlık saymaz', () => {
    expect(
      sessionScopeBlockReason(session({ id: 'w', workspace: 'C:/Proje' }), 'c:/proje'),
    ).toBeNull();
  });
});

describe('runRootForSession — koşu kökü oturuma sabitlenir', () => {
  it('oturumun kapsamı varsa onu döndürür (açık kök farklı olsa da)', () => {
    expect(runRootForSession(session({ id: 'a', workspace: '/p/a' }), '/p/b')).toBe('/p/a');
  });

  it('kapsam yazımı kanonikleştirilir', () => {
    expect(runRootForSession(session({ id: 'a', workspace: '/p/a/' }), '/p/b')).toBe('/p/a');
    expect(runRootForSession(session({ id: 'a', workspace: 'C:\\p\\a' }), '/p/b')).toBe('C:/p/a');
  });

  it('kapsamı boş (eski) oturum açık kökle çalışır', () => {
    expect(runRootForSession(session({ id: 'old' }), '/p/b')).toBe('/p/b');
    expect(runRootForSession(null, '/p/b')).toBe('/p/b');
  });

  it('açık kök de kanonikleştirilir; ikisi de boşsa boş döner', () => {
    expect(runRootForSession(session({ id: 'old' }), '/p/b/')).toBe('/p/b');
    expect(runRootForSession(session({ id: 'old' }), '')).toBe('');
    expect(runRootForSession(session({ id: 'old' }), null)).toBe('');
    expect(runRootForSession(null, undefined)).toBe('');
  });

  it('dosya sistemi kökü "/" koşu kökü sayılmaz (UNSCOPED ile aynı asimetri)', () => {
    // `/` workspace olarak seçilemez; elle bozulmuş ayardan gelirse koşu başlamasın.
    expect(runRootForSession(session({ id: 'old' }), '/')).toBe('');
    expect(runRootForSession(session({ id: 'root', workspace: '/' }), '/p/b')).toBe('/p/b');
  });
});

describe('scopeSwitchBlock — karar 3 geçiş kilidi', () => {
  it('bekleyen onay varsa önce onu bildirir', () => {
    expect(scopeSwitchBlock({ streaming: true, pendingApprovals: 2 })).toBe('pending');
    expect(scopeSwitchBlock({ streaming: false, pendingApprovals: 1 })).toBe('pending');
  });

  it('yalnız akış varsa streaming döner', () => {
    expect(scopeSwitchBlock({ streaming: true, pendingApprovals: 0 })).toBe('streaming');
  });

  it('meşguliyet yoksa geçiş serbesttir', () => {
    expect(scopeSwitchBlock({ streaming: false, pendingApprovals: 0 })).toBeNull();
  });
});
