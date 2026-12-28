import { beforeEach, describe, expect, it } from 'vitest';
import type { Session } from '../types';
import {
  __resetSessionSummaryCache,
  countOutside,
  selectGeneralSummaries,
  selectSessionSummaries,
  selectSummariesInScope,
  summarizeSession,
} from './sessionSummaries';

function session(over: Partial<Session> & { id: string }): Session {
  return {
    name: over.id,
    createdAt: 0,
    updatedAt: 0,
    provider: 'anthropic',
    model: 'claude',
    messages: [],
    ...over,
  } as Session;
}

describe('Faz 2 — oturum özeti', () => {
  beforeEach(() => {
    __resetSessionSummaryCache();
  });

  it('görünen alanlar sabitse aynı referansı döndürür', () => {
    // Sabit bir dakika tabanı: gerçek saat kullanıldığında test, dakika
    // sınırına denk geldiğinde (saniye < ~5) platformdan çalışma anına göre
    // kaydığı için kırılganlaşıyordu.
    const base = 1_796_481_600_000;
    const a = session({ id: 'a', updatedAt: base, messages: [{ id: 'm1' } as never] });
    const s1 = summarizeSession(a);
    // Aynı dakika içinde içerik büyüse bile özet referansı korunur.
    const b = {
      ...a,
      messages: [{ id: 'm1' } as never, { id: 'm2' } as never],
      updatedAt: base + 1000,
    };
    const s2 = summarizeSession(b);
    expect(s1.messageCount).toBe(1);
    expect(s2.messageCount).toBe(2);
    expect(s2).not.toBe(s1);

    // Mesaj sayısı aynı, aynı dakika → aynı referans.
    const c = { ...b, updatedAt: base + 2000 };
    expect(summarizeSession(c)).toBe(s2);
  });

  it('dakika değişince yeni özet üretir', () => {
    const base = 1_796_481_600_000;
    const a = session({ id: 'a', updatedAt: base });
    const s1 = summarizeSession(a);
    const s2 = summarizeSession({ ...a, updatedAt: base + 60_000 });
    expect(s2).not.toBe(s1);
    expect(s2.updatedAt).toBe(s1.updatedAt + 60_000);
  });

  it('ad/model/mod değişimi özeti tazeler', () => {
    const a = session({ id: 'a', updatedAt: 1000 });
    const s1 = summarizeSession(a);
    const s2 = summarizeSession({ ...a, name: 'yeni' });
    expect(s2).not.toBe(s1);
    expect(s2.name).toBe('yeni');
  });

  it('arşiv bilgisi korunur ve liste sırası bozulmaz', () => {
    const list = [
      session({ id: 'a', updatedAt: 1000 }),
      session({ id: 'b', updatedAt: 2000, deletedAt: 3000 }),
    ];
    const out = selectSessionSummaries(list);
    expect(out.map((s) => s.id)).toEqual(['a', 'b']);
    expect(out[1].deletedAt).toBe(3000);
  });

  it('özet tam mesaj içeriğini taşımaz', () => {
    const out = summarizeSession(
      session({
        id: 'a',
        agentMode: 'build',
        messages: [{ id: 'm', content: 'x'.repeat(10_000) } as never],
      }),
    );
    // Alan listesi nöbetçisi: özete yeni alan eklenirse burada bilinçli
    // olarak güncellenir (yanlışlıkla mesaj içeriği sızmasın).
    expect(Object.keys(out).sort()).toEqual(
      ['agentMode', 'id', 'messageCount', 'model', 'name', 'updatedAt', 'workspace'].sort(),
    );
  });
});

// ── Workspace kapsamı: özet + kapsamlı seçici ───────────────────────────────

describe('Workspace kapsamı — özet ve süzme', () => {
  beforeEach(() => {
    __resetSessionSummaryCache();
  });

  const mk = (id: string, over: Partial<Session> = {}) => session({ id, updatedAt: 1000, ...over });

  it('özet kapsamı normalize ederek taşır (genel kova = "")', () => {
    expect(summarizeSession(mk('a', { workspace: '/p/a/' })).workspace).toBe('/p/a');
    expect(summarizeSession(mk('b')).workspace).toBe('');
    expect(summarizeSession(mk('c', { workspace: 'C:\\X\\' })).workspace).toBe('C:/X');
  });

  it('kapsam değişimi özeti tazeler (görünen alan)', () => {
    const a = mk('a', { workspace: '/p/a' });
    const s1 = summarizeSession(a);
    const s2 = summarizeSession({ ...a, workspace: '/p/b' });
    expect(s2).not.toBe(s1);
    expect(s2.workspace).toBe('/p/b');
  });

  it('kapsamın farklı yazımı yeni özet üretmez (referans korunur)', () => {
    const s1 = summarizeSession(mk('a', { workspace: '/p/a' }));
    const s2 = summarizeSession(mk('a', { workspace: '/p/a/' }));
    expect(s2).toBe(s1);
    expect(s2.workspace).toBe('/p/a');
  });

  it('selectSessionSummaries kapsam verilmeden TÜM oturumları döndürür', () => {
    const list = [mk('a', { workspace: '/p/a' }), mk('b'), mk('c', { workspace: '/p/b' })];
    expect(selectSessionSummaries(list).map((s) => s.id)).toEqual(['a', 'b', 'c']);
  });

  it('selectSessionSummaries kapsam verilince yalnız o kapsamı döndürür', () => {
    const list = [mk('a', { workspace: '/p/a' }), mk('b'), mk('c', { workspace: '/p/b' })];
    expect(selectSessionSummaries(list, '/p/a/').map((s) => s.id)).toEqual(['a']);
    expect(selectSessionSummaries(list, '').map((s) => s.id)).toEqual(['b']);
  });

  it('kapsamlı seçici arşivlenmiş oturumları da döndürür (süzme çağıranın işi)', () => {
    const list = [mk('a', { workspace: '/p/a' }), mk('b', { workspace: '/p/a', deletedAt: 5 })];
    const out = selectSessionSummaries(list, '/p/a');
    expect(out.map((s) => s.id)).toEqual(['a', 'b']);
    expect(out[1].deletedAt).toBe(5);
  });

  it('countOutside kapsam dışındaki arşivsiz oturumları sayar (klasörsüz hariç)', () => {
    const list = [mk('a', { workspace: '/p/a' }), mk('b'), mk('c', { workspace: '/p/b' })];
    const summaries = selectSessionSummaries(list);
    // Klasörsüz 'b' Sidebar'da "Genel" grubunda görünür; ipucu yalnız 'c'yi sayar.
    expect(countOutside(summaries, '/p/a')).toBe(1);
    expect(countOutside(summaries, '')).toBe(2);
    // Arşivlenmiş yabancı oturum sayılmaz.
    const withArchived = selectSessionSummaries([
      ...list,
      mk('d', { workspace: '/p/z', deletedAt: 9 }),
    ]);
    expect(countOutside(withArchived, '/p/a')).toBe(1);
  });

  it('selectGeneralSummaries yalnız klasörsüz oturumları döndürür', () => {
    const list = [
      mk('a', { workspace: '/p/a' }),
      mk('b'),
      mk('c', { workspace: '/p/b' }),
      mk('d', { deletedAt: 7 }),
    ];
    const summaries = selectSessionSummaries(list);
    // Arşiv süzmesi çağıranın işi (selectSummariesInScope ile aynı sözleşme).
    expect(selectGeneralSummaries(summaries).map((s) => s.id)).toEqual(['b', 'd']);
  });

  it('selectGeneralSummaries hariç tutulan kimlikleri düşürür (aynı oturum iki satır olmaz)', () => {
    const list = [mk('a', { workspace: '/p/a' }), mk('b'), mk('c')];
    const summaries = selectSessionSummaries(list);
    // Sidebar, kapsam listesinde sabitlenen aktif oturumu genel gruptan düşürür.
    expect(selectGeneralSummaries(summaries).map((s) => s.id)).toEqual(['b', 'c']);
    expect(selectGeneralSummaries(summaries, new Set(['b'])).map((s) => s.id)).toEqual(['c']);
    // Kapsam listesinde olmayan bir kimseyi düşürmek genel kovayı etkilemez.
    expect(selectGeneralSummaries(summaries, new Set(['a'])).map((s) => s.id)).toEqual(['b', 'c']);
  });

  it('countOutside kapsam yazımı farklı olsa da aynı klasörü saymaz', () => {
    const summaries = selectSessionSummaries([mk('a', { workspace: '/p/a' })]);
    expect(countOutside(summaries, '/p/a/')).toBe(0);
    expect(countOutside(summaries, 'C:/X')).toBe(1);
  });

  it('selectSummariesInScope yalnız açık klasörün oturumlarını döndürür', () => {
    const list = [
      mk('a', { workspace: '/p/a' }),
      mk('b'),
      mk('c', { workspace: '/p/b' }),
      mk('d', { workspace: '/p/a/', deletedAt: 7 }),
    ];
    const summaries = selectSessionSummaries(list);
    const scoped = selectSummariesInScope(summaries, '/p/a');
    // Kapsam yazımı farklı olsa da aynı klasör sayılır; arşiv süzmesi çağıranın işi.
    expect(scoped.map((s) => s.id)).toEqual(['a', 'd']);
    expect(scoped[1].deletedAt).toBe(7);
    // Genel kova ayrı bir kapsamdır.
    expect(selectSummariesInScope(summaries, '').map((s) => s.id)).toEqual(['b']);
    expect(selectSummariesInScope(summaries, '/p/yok')).toEqual([]);
  });

  it('selectSummariesInScope aktif oturumu sabitler (gizli sohbet ekranda kalmasın)', () => {
    const list = [mk('a', { workspace: '/p/a' }), mk('b', { workspace: '/p/b' })];
    const summaries = selectSessionSummaries(list);
    // Kapsam dışı ama aktif → listede görünür (kullanıcı nerede olduğunu görsün).
    expect(selectSummariesInScope(summaries, '/p/a', 'b').map((s) => s.id)).toEqual(['a', 'b']);
    // Aktif oturum zaten kapsamdaysa liste değişmez.
    expect(selectSummariesInScope(summaries, '/p/a', 'a').map((s) => s.id)).toEqual(['a']);
  });
});

describe('Faz 11 — arşiv stub’ı özet sayımı', () => {
  it('gövdesiz stub’da mesaj sayısı saklanan messageCount’tan gelir', () => {
    __resetSessionSummaryCache();
    const stub = session({
      id: 'arch',
      deletedAt: 7,
      messages: [],
      bodyUnloaded: true,
      messageCount: 42,
      preview: 'eski sohbet',
    });
    const s = summarizeSession(stub);
    expect(s.messageCount).toBe(42);
    expect(s.deletedAt).toBe(7);
    // Tam oturumda hâlâ messages.length kullanılır.
    const full = session({ id: 'tam', messages: [{ id: 'm1' } as never, { id: 'm2' } as never] });
    expect(summarizeSession(full).messageCount).toBe(2);
  });
});
