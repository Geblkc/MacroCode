import { describe, expect, it } from 'vitest';
import { dirtyTabs, mergeVisited, nextTabIndex, TABS, type Draft, type TabId } from './types';

describe('nextTabIndex — sekme rayı klavye navigasyonu', () => {
  const count = 6;

  it('aşağı/sağ tuşu sonraki sekmeye gider', () => {
    expect(nextTabIndex('ArrowDown', 0, count)).toBe(1);
    expect(nextTabIndex('ArrowRight', 2, count)).toBe(3);
  });

  it('yukarı/sol tuşu önceki sekmeye gider', () => {
    expect(nextTabIndex('ArrowUp', 3, count)).toBe(2);
    expect(nextTabIndex('ArrowLeft', 0, count)).toBe(count - 1);
  });

  it('ilk sekmede yukarı → son sekme, son sekmede aşağı → ilk sekme (döngü)', () => {
    expect(nextTabIndex('ArrowUp', 0, count)).toBe(5);
    expect(nextTabIndex('ArrowDown', 5, count)).toBe(0);
  });

  it('Home başa, End sona gider', () => {
    expect(nextTabIndex('Home', 4, count)).toBe(0);
    expect(nextTabIndex('End', 1, count)).toBe(count - 1);
  });

  it('ilgisiz tuşlar iş yapmaz (-1)', () => {
    expect(nextTabIndex('Tab', 0, count)).toBe(-1);
    expect(nextTabIndex('Enter', 0, count)).toBe(-1);
    expect(nextTabIndex('a', 2, count)).toBe(-1);
  });

  it('geçersiz durumlarda -1 döner', () => {
    expect(nextTabIndex('ArrowDown', 0, 0)).toBe(-1);
    expect(nextTabIndex('ArrowDown', -1, count)).toBe(-1);
  });
});

describe('mergeVisited — ziyaret edilen sekmeler', () => {
  it('yeni sekmeyi listeye ekler', () => {
    expect(mergeVisited(['providers'], 'models')).toEqual(['providers', 'models']);
  });

  it('aynı sekmeyi tekrar eklemez (referans korunur)', () => {
    const list: TabId[] = ['providers', 'models'];
    expect(mergeVisited(list, 'models')).toBe(list);
  });
});

describe('TABS — sekme tanımları', () => {
  it('her sekme id benzersizdir', () => {
    const ids = TABS.map((tb) => tb.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('her sekmenin ikonu ve etiketi var', () => {
    for (const tb of TABS) {
      expect(tb.icon).toBeTruthy();
      expect(tb.labelKey).toBeTruthy();
    }
  });

  it('gelişmiş sekmesi vardır ve genel ilk sıradadır', () => {
    expect(TABS.some((tb) => tb.id === 'advanced')).toBe(true);
    expect(TABS[0].id).toBe('appearance');
  });
});

describe('dirtyTabs — değişen sekmeler', () => {
  it('değişiklik yoksa boş döner', () => {
    expect(dirtyTabs({} as Draft, {} as Draft)).toEqual([]);
  });

  it('fontSize değişince Genel sekmesi işaretlenir', () => {
    expect(dirtyTabs({ fontSize: 14 } as Draft, { fontSize: 13 } as Draft)).toEqual(['appearance']);
  });

  it('birden fazla sekmedeki değişikliği doğru sırayla döndürür', () => {
    const a = { fontSize: 13, customModels: [], auditEnabled: true } as unknown as Draft;
    const b = {
      fontSize: 14,
      customModels: [{ id: 'x' }],
      auditEnabled: false,
    } as unknown as Draft;
    expect(dirtyTabs(b, a)).toEqual(['appearance', 'models', 'advanced']);
  });

  it('secrets gibi iç içe alanlar da karşılaştırılır', () => {
    const a = { secrets: { openai: { value: '', hint: '', deleted: false } } } as unknown as Draft;
    const b = {
      secrets: { openai: { value: 'sk-1', hint: '', deleted: false } },
    } as unknown as Draft;
    expect(dirtyTabs(b, a)).toEqual(['providers']);
  });
});

describe('dirtyTabs — görünüm ayarları', () => {
  it('sohbet arka planı değişince Görünüm sekmesi işaretlenir', () => {
    expect(
      dirtyTabs(
        { chatBackground: 'neon' } as unknown as Draft,
        { chatBackground: 'none' } as unknown as Draft,
      ),
    ).toEqual(['appearance']);
  });

  it('hareket profili ve mesaj animasyonu değişikliği de Görünüm’e düşer', () => {
    expect(
      dirtyTabs(
        { motionLevel: 'off', messageAnimation: 'fade' } as unknown as Draft,
        { motionLevel: 'full', messageAnimation: 'rise' } as unknown as Draft,
      ),
    ).toEqual(['appearance']);
  });
});
