import { describe, expect, it } from 'vitest';
import { APPROVAL_BODY_PREVIEW_CHARS, APPROVAL_LARGE_PAYLOAD_CHARS } from './engine/approvalDetail';
import { approvalAgentLabel, approvalView } from './approvalView';

const detail = (over: Partial<Parameters<typeof approvalView>[0]> = {}) => ({
  summary: 'a.ts',
  body: 'x',
  bodyChars: 1,
  collapsible: true,
  ...over,
});

describe('D3 — approvalView', () => {
  it('gövde yoksa hiçbir şey gösterilmez', () => {
    expect(approvalView(detail({ body: null, bodyChars: 0 }), false)).toEqual({
      shownBody: null,
      togglable: false,
      large: false,
    });
  });

  it('boş gövde null sayılır (boş pre çizilmez)', () => {
    expect(approvalView(detail({ body: '', bodyChars: 0 }), false).shownBody).toBeNull();
  });

  it('kısa gövde kırpılmaz, düğme yok', () => {
    const v = approvalView(detail({ body: 'kısa' }), false);
    expect(v.shownBody).toBe('kısa');
    expect(v.togglable).toBe(false);
  });

  it('uzun gövde varsayılan kırpılır, "tümünü göster" düğmesi çıkar', () => {
    const body = 'a'.repeat(APPROVAL_BODY_PREVIEW_CHARS + 10);
    const v = approvalView(detail({ body, bodyChars: body.length }), false);
    expect(v.togglable).toBe(true);
    expect(v.shownBody!.length).toBe(APPROVAL_BODY_PREVIEW_CHARS + 1); // + "…"
    expect(v.shownBody!.endsWith('…')).toBe(true);
  });

  it('genişletildiğinde tam gövde döner (veri kaybı yok)', () => {
    const body = 'b'.repeat(APPROVAL_BODY_PREVIEW_CHARS + 10);
    const v = approvalView(detail({ body, bodyChars: body.length }), true);
    expect(v.shownBody).toBe(body);
  });

  it('collapsible=false ise uzun gövde de kırpılmaz (exec komutu)', () => {
    const body = 'rm -rf ./build ' + 'y'.repeat(APPROVAL_BODY_PREVIEW_CHARS * 2);
    const v = approvalView(detail({ body, bodyChars: body.length, collapsible: false }), false);
    expect(v.togglable).toBe(false);
    expect(v.shownBody).toBe(body);
  });

  it('büyük yük eşiğinde uyarı işareti', () => {
    expect(approvalView(detail({ bodyChars: APPROVAL_LARGE_PAYLOAD_CHARS }), false).large).toBe(
      false,
    );
    expect(approvalView(detail({ bodyChars: APPROVAL_LARGE_PAYLOAD_CHARS + 1 }), false).large).toBe(
      true,
    );
    // Gövde yoksa uyarı da yok.
    expect(approvalView(detail({ body: null, bodyChars: 1e6 }), false).large).toBe(false);
  });

  it('tam eşik uzunluğundaki gövde kırpılmaz (sınır dahil)', () => {
    const body = 'c'.repeat(APPROVAL_BODY_PREVIEW_CHARS);
    const v = approvalView(detail({ body, bodyChars: body.length }), false);
    expect(v.togglable).toBe(false);
    expect(v.shownBody).toBe(body);
  });
});

describe('D3 — approvalAgentLabel', () => {
  it('lead (koordinatör) etiket üretmez', () => {
    expect(approvalAgentLabel('lead')).toBeUndefined();
  });

  it('worker kimliği etiket olur', () => {
    expect(approvalAgentLabel('reviewer')).toBe('reviewer');
  });

  it('boş/undefined güvenli', () => {
    expect(approvalAgentLabel(undefined)).toBeUndefined();
    expect(approvalAgentLabel(null)).toBeUndefined();
    expect(approvalAgentLabel('   ')).toBeUndefined();
  });

  it('boşluklu kimlik kırpılır', () => {
    expect(approvalAgentLabel(' writer ')).toBe('writer');
    expect(approvalAgentLabel(' lead ')).toBeUndefined();
  });
});
