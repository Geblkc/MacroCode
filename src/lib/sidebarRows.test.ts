import { describe, expect, it } from 'vitest';
import { activeSessionsOfProject, projectLabel, type SidebarSession } from './sidebarRows';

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
