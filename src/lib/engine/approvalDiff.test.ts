import { describe, expect, it } from 'vitest';
import {
  APPROVAL_DIFF_PREVIEW_LINES,
  approvalDiffView,
  lineDiff,
  splitDiffLines,
} from './approvalDiff';

describe('approvalDiff', () => {
  it('satırları normalize eder (CRLF, son satır sonu)', () => {
    expect(splitDiffLines('a\r\nb\r\n')).toEqual(['a', 'b']);
    expect(splitDiffLines('')).toEqual([]);
    expect(splitDiffLines('\n')).toEqual([]);
  });

  it('yeni dosyada tüm satırlar eklenen olur', () => {
    const d = lineDiff('', 'bir\niki');
    expect(d.added).toBe(2);
    expect(d.deleted).toBe(0);
    expect(d.rows.map((r) => [r.kind, r.oldNo, r.newNo, r.text])).toEqual([
      ['add', null, 1, 'bir'],
      ['add', null, 2, 'iki'],
    ]);
  });

  it('silinen satırlar kırmızı, eklenenler yeşil işaretlenir', () => {
    const d = lineDiff('a\nb\nc', 'a\nx\nc');
    expect(d.added).toBe(1);
    expect(d.deleted).toBe(1);
    expect(d.rows).toEqual([
      { kind: 'ctx', oldNo: 1, newNo: 1, text: 'a' },
      { kind: 'del', oldNo: 2, newNo: null, text: 'b' },
      { kind: 'add', oldNo: null, newNo: 2, text: 'x' },
      { kind: 'ctx', oldNo: 3, newNo: 3, text: 'c' },
    ]);
  });

  it('çoğunlukla aynı içerikte yalnız değişen satırı işaretler', () => {
    const old = ['1', '2', '3', '4', '5'].join('\n');
    const next = ['1', '2', '3', 'dört', '5', '6'].join('\n');
    const d = lineDiff(old, next);
    expect(d.rows.filter((r) => r.kind === 'del').map((r) => r.text)).toEqual(['4']);
    expect(d.rows.filter((r) => r.kind === 'add').map((r) => r.text)).toEqual(['dört', '6']);
  });

  it('uzun diff önizlemesi varsayılan kırpılır, genişletince tümü döner', () => {
    const content = Array.from({ length: APPROVAL_DIFF_PREVIEW_LINES + 5 }, (_, i) => `l${i}`).join(
      '\n',
    );
    const diff = lineDiff('', content);
    const preview = approvalDiffView(diff, false);
    expect(preview.togglable).toBe(true);
    expect(preview.rows).toHaveLength(APPROVAL_DIFF_PREVIEW_LINES);
    expect(preview.hidden).toBe(5);
    const all = approvalDiffView(diff, true);
    expect(all.rows).toHaveLength(diff.rows.length);
    expect(all.hidden).toBe(0);
  });
});
