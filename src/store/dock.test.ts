import { describe, expect, it } from 'vitest';
import {
  DOCK_TABS,
  DOCK_TAB_META,
  normalizeDockTab,
  normalizeHiddenDockTabs,
  resolveDockTab,
  visibleDockTabs,
} from './dock';

describe('Faz 4 — dock sekme migrasyonu', () => {
  it('eski git sekmesini changes olarak yükler', () => {
    expect(normalizeDockTab('git')).toBe('changes');
  });

  it('geçerli sekmeleri korur', () => {
    for (const tab of DOCK_TABS) expect(normalizeDockTab(tab)).toBe(tab);
  });

  it('bilinmeyen/boş değeri ilk sekmeye düşürür', () => {
    expect(normalizeDockTab('yok')).toBe('artifacts');
    expect(normalizeDockTab(undefined)).toBe('artifacts');
    expect(normalizeDockTab(42)).toBe('artifacts');
  });
});

describe('DOCK_TAB_META — sekme etiket tablosu', () => {
  it('her sekme için etiket ve kısa etiket vardır', () => {
    for (const tab of DOCK_TABS) {
      const meta = DOCK_TAB_META[tab];
      expect(meta.labelKey).toBeTruthy();
      expect(meta.shortKey).toBeTruthy();
    }
  });
});

describe('normalizeHiddenDockTabs — gizli sekme kaydı', () => {
  it('dizi olmayan değeri boş listeye indirger', () => {
    expect(normalizeHiddenDockTabs(undefined)).toEqual([]);
    expect(normalizeHiddenDockTabs(null)).toEqual([]);
    expect(normalizeHiddenDockTabs('context')).toEqual([]);
  });

  it('geçerli sekmeleri DOCK_TABS sırasında döndürür', () => {
    expect(normalizeHiddenDockTabs(['context', 'artifacts'])).toEqual(['artifacts', 'context']);
  });

  it('tekrarları ve bilinmeyen değerleri ayıklar', () => {
    expect(normalizeHiddenDockTabs(['team', 'team', 'yok', 42, null])).toEqual(['team']);
  });

  it('eski git sekmesini changes olarak eşler', () => {
    expect(normalizeHiddenDockTabs(['git'])).toEqual(['changes']);
  });
});

describe('visibleDockTabs — görünür sekmeler', () => {
  it('gizli olmayan tüm sekmeleri döndürür', () => {
    expect(visibleDockTabs([])).toEqual([...DOCK_TABS]);
  });

  it('gizlenen sekmeleri sıradan çıkarır', () => {
    expect(visibleDockTabs(['browser', 'acp'])).toEqual(
      DOCK_TABS.filter((t) => t !== 'browser' && t !== 'acp'),
    );
  });

  it('tüm sekmeler gizliyse boş liste', () => {
    expect(visibleDockTabs([...DOCK_TABS])).toEqual([]);
  });
});

describe('resolveDockTab — aktif sekmeyi görünüre düşürme', () => {
  it('görünür sekme değişmeden kalır', () => {
    expect(resolveDockTab('context', ['team'])).toBe('context');
  });

  it('gizli aktif sekme ilk görünür sekmeye düşer', () => {
    expect(resolveDockTab('context', ['artifacts', 'context'])).toBe('changes');
  });

  it('tüm sekmeler gizliyse giriş korunur', () => {
    expect(resolveDockTab('context', [...DOCK_TABS])).toBe('context');
  });
});
