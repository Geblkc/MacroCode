import { describe, expect, it } from 'vitest';
import {
  activeSessionsOfProject,
  buildGroupActivityMaps,
  groupSessionsByWorkspace,
  nextSessionInGroupOrder,
  projectLabel,
  sessionsInGroupOrder,
  type SidebarSession,
} from './sidebarRows';

function row(id: string, over: Partial<SidebarSession> = {}): SidebarSession {
  return { id, name: id, updatedAt: 0, workspace: '', ...over };
}

describe('sidebarRows — activeSessionsOfProject', () => {
  it('arşivli satırlar listeye girmez', () => {
    const list = [
      row('a', { workspace: '/p/a', updatedAt: 1 }),
      row('b', { workspace: '/p/a', updatedAt: 2, deletedAt: 99 }),
    ];
    expect(activeSessionsOfProject(list, '/p/a').map((s) => s.id)).toEqual(['a']);
  });

  it('başka klasörün oturumu sızmaz', () => {
    const list = [row('a', { workspace: '/p/a' }), row('b', { workspace: '/p/b' })];
    expect(activeSessionsOfProject(list, '/p/a').map((s) => s.id)).toEqual(['a']);
  });

  it('kapsam yazımı farklı olsa da aynı klasör sayılır', () => {
    const list = [row('a', { workspace: '/p/a/' }), row('b', { workspace: '/p/a' })];
    expect(activeSessionsOfProject(list, '/p/a').map((s) => s.id)).toEqual(
      expect.arrayContaining(['a', 'b']),
    );
    expect(activeSessionsOfProject(list, '/p/a')).toHaveLength(2);
  });

  it('genel kova (boş kapsam) ayrı bir kapsamdır', () => {
    const list = [row('a', { workspace: '/p/a' }), row('b', { workspace: '' })];
    expect(activeSessionsOfProject(list, '').map((s) => s.id)).toEqual(['b']);
    expect(activeSessionsOfProject(list, '/p/a').map((s) => s.id)).toEqual(['a']);
  });

  it('updatedAt azalan sıralar (en yeni üstte)', () => {
    const list = [
      row('eski', { workspace: '/p/a', updatedAt: 100 }),
      row('yeni', { workspace: '/p/a', updatedAt: 300 }),
      row('orta', { workspace: '/p/a', updatedAt: 200 }),
    ];
    expect(activeSessionsOfProject(list, '/p/a').map((s) => s.id)).toEqual([
      'yeni',
      'orta',
      'eski',
    ]);
  });

  it('pinnedId kapsam dışındaki aktif oturumu listeye katar', () => {
    const list = [row('a', { workspace: '/p/a' }), row('b', { workspace: '/p/b', updatedAt: 9 })];
    // Aktif sohbet başka klasörde olsa da listenin başında görünür.
    expect(activeSessionsOfProject(list, '/p/a', 'b').map((s) => s.id)).toEqual(['b', 'a']);
  });

  it('pinnedId kapsam içindeyse satırı tekrar üretmez', () => {
    const list = [row('a', { workspace: '/p/a' }), row('b', { workspace: '/p/a' })];
    expect(activeSessionsOfProject(list, '/p/a', 'a')).toHaveLength(2);
  });

  it('pinnedId arşivliyse yine de listeye katılmaz', () => {
    const list = [row('a', { workspace: '/p/a' }), row('b', { workspace: '/p/a', deletedAt: 5 })];
    expect(activeSessionsOfProject(list, '/p/a', 'b').map((s) => s.id)).toEqual(['a']);
  });

  it('girdi dizisini mutasyona uğratmaz', () => {
    const list = [
      row('a', { workspace: '/p/a', updatedAt: 1 }),
      row('b', { workspace: '/p/a', updatedAt: 2 }),
    ];
    const snapshot = list.map((s) => s.id);
    const out = activeSessionsOfProject(list, '/p/a');
    expect(list.map((s) => s.id)).toEqual(snapshot);
    expect(out).not.toBe(list);
  });
});

describe('sidebarRows — groupSessionsByWorkspace', () => {
  it('oturumları kapsam başına gruplar (çapraz sızma yok)', () => {
    const list = [
      row('a1', { workspace: '/p/a', updatedAt: 1 }),
      row('a2', { workspace: '/p/a', updatedAt: 3 }),
      row('b1', { workspace: '/p/b', updatedAt: 2 }),
    ];
    const groups = groupSessionsByWorkspace(list);
    const byScope = Object.fromEntries(groups.map((g) => [g.key, g.sessions.map((s) => s.id)]));
    expect(byScope['/p/a']).toEqual(['a2', 'a1']);
    expect(byScope['/p/b']).toEqual(['b1']);
  });

  it('grup içi sıra updatedAt azalandır', () => {
    const list = [
      row('eski', { workspace: '/p/a', updatedAt: 100 }),
      row('yeni', { workspace: '/p/a', updatedAt: 300 }),
      row('orta', { workspace: '/p/a', updatedAt: 200 }),
    ];
    const [g] = groupSessionsByWorkspace(list, { activeScope: '/p/a' });
    expect(g.sessions.map((s) => s.id)).toEqual(['yeni', 'orta', 'eski']);
  });

  it('aktif kapsam ilk sıradadır, genel kova en sonda', () => {
    const list = [
      row('genel', { workspace: '', updatedAt: 999 }),
      row('b', { workspace: '/p/b', updatedAt: 500 }),
      row('a', { workspace: '/p/a', updatedAt: 1 }),
    ];
    const groups = groupSessionsByWorkspace(list, { activeScope: '/p/a' });
    expect(groups.map((g) => g.key)).toEqual(['/p/a', '/p/b', '']);
    expect(groups[0].active).toBe(true);
    expect(groups[1].active).toBe(false);
  });

  it('diğer kapsamlar en yeni oturumuna göre azalan sıralanır', () => {
    const list = [
      row('b', { workspace: '/p/b', updatedAt: 100 }),
      row('c', { workspace: '/p/c', updatedAt: 900 }),
      row('a', { workspace: '/p/a', updatedAt: 5 }),
    ];
    const groups = groupSessionsByWorkspace(list, { activeScope: '/p/a' });
    expect(groups.map((g) => g.key)).toEqual(['/p/a', '/p/c', '/p/b', '']);
  });

  it('yazımı farklı aynı klasör tek grupta toplanır', () => {
    const list = [row('a', { workspace: '/p/a/' }), row('b', { workspace: '/p/a' })];
    const groups = groupSessionsByWorkspace(list, { activeScope: '/p/a' });
    expect(groups.filter((g) => g.key === '/p/a')).toHaveLength(1);
    expect(groups[0].sessions.map((s) => s.id)).toEqual(expect.arrayContaining(['a', 'b']));
  });

  it('Windows sürücü harfi büyüklük farkı ikinci grup açmaz; kök orijinalini korur', () => {
    const list = [
      row('a', { workspace: 'C:/Proje', updatedAt: 2 }),
      row('b', { workspace: 'c:/proje', updatedAt: 1 }),
    ];
    const groups = groupSessionsByWorkspace(list, { activeScope: 'C:/Proje' });
    const win = groups.filter((g) => g.key === 'c:/proje');
    expect(win).toHaveLength(1);
    expect(win[0].sessions.map((s) => s.id)).toEqual(['a', 'b']);
    // Anahtar küçük harf, `root` orijinal büyük harfi korur (etiket de öyle).
    expect(win[0].key).toBe('c:/proje');
    expect(win[0].label).toBe('Proje');
    expect(win[0].active).toBe(true);
  });

  it('activeScope sonda ayraçlı gelse de aktif grup yakalanır', () => {
    const list = [row('a', { workspace: '/p/a', updatedAt: 1 })];
    const groups = groupSessionsByWorkspace(list, { activeScope: '/p/a/' });
    expect(groups[0]).toMatchObject({ key: '/p/a', active: true });
  });

  it('genel kovanın root alanı boştur', () => {
    const groups = groupSessionsByWorkspace([], { activeScope: '' });
    const general = groups.find((g) => g.key === '');
    expect(general?.root).toBe('');
    expect(general?.active).toBe(true);
  });

  it('arşivli satırlar hiçbir gruba girmez', () => {
    const list = [
      row('a', { workspace: '/p/a' }),
      row('arsiv', { workspace: '/p/a', deletedAt: 9 }),
      row('arsiv2', { workspace: '/p/b', deletedAt: 9 }),
    ];
    const groups = groupSessionsByWorkspace(list, { activeScope: '/p/a' });
    const ids = groups.flatMap((g) => g.sessions.map((s) => s.id));
    expect(ids).toEqual(['a']);
    // Yalnız arşivli oturumu olan kapsam boş grup olarak açılmaz (aktif kapsam hariç).
    expect(groups.map((g) => g.key)).toEqual(['/p/a', '']);
  });

  it('aktif kapsamın oturumu yoksa boş grupla görünür (includeEmptyActive)', () => {
    const list = [row('b', { workspace: '/p/b', updatedAt: 1 })];
    const groups = groupSessionsByWorkspace(list, { activeScope: '/p/a' });
    expect(groups[0]).toMatchObject({ key: '/p/a', active: true, sessions: [] });
    expect(groups.map((g) => g.key)).toEqual(['/p/a', '/p/b', '']);
  });

  it('includeEmptyActive=false → boş aktif kapsam listelenmez', () => {
    const list = [row('b', { workspace: '/p/b', updatedAt: 1 })];
    const groups = groupSessionsByWorkspace(list, {
      activeScope: '/p/a',
      includeEmptyActive: false,
    });
    expect(groups.map((g) => g.key)).toEqual(['/p/b', '']);
  });

  it('includeGeneral=false → boş genel kova listelenmez', () => {
    const list = [row('a', { workspace: '/p/a', updatedAt: 1 })];
    const groups = groupSessionsByWorkspace(list, {
      activeScope: '/p/a',
      includeGeneral: false,
    });
    expect(groups.map((g) => g.key)).toEqual(['/p/a']);
  });

  it('genel kova (boş kapsam) ayrı gruptur', () => {
    const list = [row('a', { workspace: '/p/a' }), row('g', { workspace: '' })];
    const groups = groupSessionsByWorkspace(list, { activeScope: '/p/a' });
    const general = groups.find((g) => g.key === '');
    expect(general?.sessions.map((s) => s.id)).toEqual(['g']);
    expect(groups.find((g) => g.key === '/p/a')?.sessions.map((s) => s.id)).toEqual(['a']);
  });

  it('etiket: labelsByScope varsa o, yoksa yolun son parçası', () => {
    const list = [row('a', { workspace: '/p/a' }), row('b', { workspace: '/p/b' })];
    const groups = groupSessionsByWorkspace(list, {
      activeScope: '/p/a',
      labelsByScope: { '/p/a': 'Alfa Projesi' },
    });
    expect(groups.find((g) => g.key === '/p/a')?.label).toBe('Alfa Projesi');
    expect(groups.find((g) => g.key === '/p/b')?.label).toBe('b');
    expect(groups.find((g) => g.key === '')?.label).toBe('');
  });

  it('yolun tamamı labellar: labelsByScope yoksa son parça kullanılır', () => {
    const list = [row('a', { workspace: '/home/ali/proje' })];
    const [g] = groupSessionsByWorkspace(list, { activeScope: '/home/ali/proje' });
    expect(g.label).toBe('proje');
  });

  it('hasRunning: grupta akış/ajan çalışan oturum varsa true', () => {
    const list = [
      row('a', { workspace: '/p/a', updatedAt: 2 }),
      row('b', { workspace: '/p/a', updatedAt: 1 }),
      row('c', { workspace: '/p/b', updatedAt: 1 }),
    ];
    const groups = groupSessionsByWorkspace(list, {
      activeScope: '/p/a',
      running: { b: true, c: false },
    });
    expect(groups.find((g) => g.key === '/p/a')?.hasRunning).toBe(true);
    expect(groups.find((g) => g.key === '/p/b')?.hasRunning).toBe(false);
  });

  it('pendingApprovals: gruptaki oturumların bekleyen onay toplamı', () => {
    const list = [
      row('a', { workspace: '/p/a', updatedAt: 2 }),
      row('b', { workspace: '/p/a', updatedAt: 1 }),
      row('c', { workspace: '/p/b', updatedAt: 1 }),
    ];
    const groups = groupSessionsByWorkspace(list, {
      activeScope: '/p/a',
      pending: { a: 2, b: 1, c: 3 },
    });
    expect(groups.find((g) => g.key === '/p/a')?.pendingApprovals).toBe(3);
    expect(groups.find((g) => g.key === '/p/b')?.pendingApprovals).toBe(3);
  });

  it('grup updatedAt: gruptaki en yeni oturumun zamanı', () => {
    const list = [
      row('a', { workspace: '/p/a', updatedAt: 10 }),
      row('b', { workspace: '/p/a', updatedAt: 80 }),
    ];
    const [g] = groupSessionsByWorkspace(list, { activeScope: '/p/a' });
    expect(g.updatedAt).toBe(80);
  });

  it('girdi dizisini mutasyona uğratmaz', () => {
    const list = [
      row('a', { workspace: '/p/a', updatedAt: 1 }),
      row('b', { workspace: '/p/a', updatedAt: 2 }),
    ];
    const snapshot = list.map((s) => s.id);
    const groups = groupSessionsByWorkspace(list, { activeScope: '/p/a' });
    expect(list.map((s) => s.id)).toEqual(snapshot);
    expect(groups[0].sessions).not.toBe(list);
  });

  it('bozuk elemanlar sessizce atlanır', () => {
    const list = [row('a', { workspace: '/p/a' }), null as unknown as SidebarSession];
    const groups = groupSessionsByWorkspace(list, { activeScope: '/p/a' });
    expect(groups[0].sessions.map((s) => s.id)).toEqual(['a']);
  });
});

describe('sidebarRows — sessionsInGroupOrder', () => {
  it('grup sırası → grup içi sıra düzleştirilir', () => {
    const list = [
      row('a1', { workspace: '/p/a', updatedAt: 10 }),
      row('a2', { workspace: '/p/a', updatedAt: 30 }),
      row('b1', { workspace: '/p/b', updatedAt: 20 }),
    ];
    const groups = groupSessionsByWorkspace(list, { activeScope: '/p/a' });
    expect(sessionsInGroupOrder(groups).map((s) => s.id)).toEqual(['a2', 'a1', 'b1']);
  });

  it('boş gruplar düz listeye bir şey eklemez', () => {
    const groups = groupSessionsByWorkspace([], { activeScope: '/p/a' });
    expect(sessionsInGroupOrder(groups)).toEqual([]);
  });
});

describe('sidebarRows — nextSessionInGroupOrder (Ctrl+Tab, Faz 4)', () => {
  const list = [
    row('a1', { workspace: '/p/a', updatedAt: 10 }),
    row('a2', { workspace: '/p/a', updatedAt: 30 }),
    row('b1', { workspace: '/p/b', updatedAt: 20 }),
    row('g1', { workspace: '', updatedAt: 40 }),
  ];

  it('ileri yönde tüm workspace gruplarını dolaşır (aktif kapsam ilk)', () => {
    const seen: string[] = ['a2'];
    let cur = 'a2';
    for (let i = 0; i < 3; i++) {
      const next = nextSessionInGroupOrder(list, cur, '/p/a');
      expect(next).not.toBeNull();
      cur = next?.id ?? '';
      seen.push(cur);
    }
    // a2 → a1 (aktif kapsam) → b1 (diğer kapsam) → g1 (genel kova, sonda)
    expect(seen).toEqual(['a2', 'a1', 'b1', 'g1']);
  });

  it('backward: ters yönde ilerler ve başta sona sarar', () => {
    // a2'den geriye: liste başı → sona sarar (g1).
    expect(nextSessionInGroupOrder(list, 'a2', '/p/a', true)?.id).toBe('g1');
    expect(nextSessionInGroupOrder(list, 'g1', '/p/a', true)?.id).toBe('b1');
    expect(nextSessionInGroupOrder(list, 'b1', '/p/a', true)?.id).toBe('a1');
  });

  it('başka workspace oturumuna geçiş artık MÜMKÜN (eski davranış yalnız açık kapsamdı)', () => {
    // `/p/a` açık; `/p/b` oturumu da dolaşıma girer.
    const ids = [
      nextSessionInGroupOrder(list, 'a1', '/p/a')?.id,
      nextSessionInGroupOrder(list, 'g1', '/p/a')?.id,
    ];
    expect(ids).toContain('b1');
  });

  it('arşivli oturumlar gezinmede atlanır', () => {
    const withArchived = [...list, row('a3', { workspace: '/p/a', updatedAt: 99, deletedAt: 5 })];
    const next = nextSessionInGroupOrder(withArchived, 'a2', '/p/a');
    expect(next?.id).toBe('a1');
  });

  it('aktif oturum listede yoksa baştan başlar', () => {
    expect(nextSessionInGroupOrder(list, 'yok', '/p/a')?.id).toBe('a2');
  });

  it('tek oturum varsa gezinilecek bir şey yok (null)', () => {
    const one = [row('a1', { workspace: '/p/a', updatedAt: 10 })];
    expect(nextSessionInGroupOrder(one, 'a1', '/p/a')).toBeNull();
  });

  it('boş liste null döner', () => {
    expect(nextSessionInGroupOrder([], null, '/p/a')).toBeNull();
  });
});

describe('sidebarRows — buildGroupActivityMaps (Faz 5)', () => {
  it('akışı süren oturumları "çalışıyor" sayar', () => {
    const { running } = buildGroupActivityMaps({ a: true, b: false }, {}, {});
    expect(running).toEqual({ a: true });
  });

  it('ajan aktivitesi olan oturum da çalışıyor sayılır (akış bayrağı olmasa bile)', () => {
    const { running } = buildGroupActivityMaps({}, { c: { phase: 'tool' } }, {});
    expect(running).toEqual({ c: true });
  });

  it('bekleyen onay sayısı listelerin uzunluğundan gelir; boş listeler sayılmaz', () => {
    const { pending } = buildGroupActivityMaps({}, {}, { a: [1, 2], b: [], c: [1] });
    expect(pending).toEqual({ a: 2, c: 1 });
  });

  it('tanımsız/bozuk girdiler güvenle ele alınır', () => {
    expect(buildGroupActivityMaps(undefined, undefined, undefined)).toEqual({
      running: {},
      pending: {},
    });
    expect(buildGroupActivityMaps({ a: undefined }, {}, { a: undefined })).toEqual({
      running: {},
      pending: {},
    });
  });
});

describe('sidebarRows — projectLabel', () => {
  it('açık etiket varsa onu kullanır', () => {
    expect(projectLabel('macrocode', '/home/ali/proje')).toBe('macrocode');
  });

  it('etiket yoksa yolun son parçasını kullanır', () => {
    expect(projectLabel(undefined, '/home/ali/proje')).toBe('proje');
    expect(projectLabel('', '/home/ali/proje/')).toBe('proje');
    expect(projectLabel('   ', '/home/ali/proje')).toBe('proje');
  });

  it('Windows ayracıyla da son parçayı bulur', () => {
    expect(projectLabel(undefined, 'C:\\Users\\ali\\proje')).toBe('proje');
    expect(projectLabel(undefined, 'C:\\Users\\ali\\proje\\')).toBe('proje');
  });

  it('kök ve etiket yoksa boş döner (çağıran "genel" gösterir)', () => {
    expect(projectLabel(undefined, '')).toBe('');
    expect(projectLabel('', '   ')).toBe('');
  });
});
