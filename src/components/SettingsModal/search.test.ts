import { describe, expect, it } from 'vitest';
import { makeT } from '../../lib/i18n';
import { searchSettings, SETTING_ENTRIES } from './search';
import { TABS } from './types';

const t = makeT('tr');

describe('searchSettings — ayar arama', () => {
  it('boş sorgu sonuç döndürmez', () => {
    expect(searchSettings('', t)).toEqual([]);
    expect(searchSettings('   ', t)).toEqual([]);
  });

  it('alan adı/anahtar kelimeyle ilgili ayarı bulur', () => {
    const hits = searchSettings('temperature', t);
    expect(hits.some((h) => h.id === 'params.model')).toBe(true);
    expect(hits.some((h) => h.tab === 'params')).toBe(true);
  });

  it('Türkçe etiketle arar', () => {
    const hits = searchSettings('kontrast', t);
    expect(hits.some((h) => h.id === 'appearance.contrast')).toBe(true);
  });

  it('büyük/küçük harf ve Türkçe karakter farkını yok sayar', () => {
    const hits = searchSettings('GORUNUM', t);
    expect(hits.some((h) => h.id === 'appearance.view')).toBe(true);
  });

  it('eşleşme yoksa boş döner', () => {
    expect(searchSettings('zzzz-olmayan-ayar', t)).toEqual([]);
  });

  it('sonuçlar limit ile sınırlanır', () => {
    expect(searchSettings('model', t, 2).length).toBeLessThanOrEqual(2);
  });
});

describe('SETTING_ENTRIES — dizin bütünlüğü', () => {
  it('kayıt id’leri benzersizdir ve geçerli sekme/hedefe işaret eder', () => {
    const ids = SETTING_ENTRIES.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    const tabs = new Set(TABS.map((tb) => tb.id));
    for (const e of SETTING_ENTRIES) {
      expect(tabs.has(e.tab)).toBe(true);
      expect(e.anchor).toBeTruthy();
      expect(e.keywords.length).toBeGreaterThan(0);
    }
  });
});
