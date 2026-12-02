import { describe, expect, it } from 'vitest';
import { DOCK_TABS, normalizeDockTab } from './dock';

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
