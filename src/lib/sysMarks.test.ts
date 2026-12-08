import { describe, expect, it } from 'vitest';
import { stripSysMarks } from './sysMarks';

describe('stripSysMarks — ekrandan `///` temizliği', () => {
  it('tek satırlık sistem çıktısındaki işareti siler', () => {
    expect(stripSysMarks('/// yazıldı: src/a.ts')).toBe('yazıldı: src/a.ts');
  });

  it('işaretsiz metni olduğu gibi bırakır', () => {
    expect(stripSysMarks('sade metin')).toBe('sade metin');
  });

  it('hata/uyarı işaretini de temizler', () => {
    expect(stripSysMarks('✗ komut başarısız')).toBe('komut başarısız');
    expect(stripSysMarks('! dikkat')).toBe('dikkat');
  });

  it('işaret ile metin arasında boşluk yoksa da temizler', () => {
    expect(stripSysMarks('///yazıldı')).toBe('yazıldı');
    expect(stripSysMarks('///  iki boşluk')).toBe('iki boşluk');
  });

  it('çok satırlı homojen blokta her satırın işaretini siler', () => {
    // `summarizeWorkspace` (context.ts) tam olarak bu biçimi üretir.
    const input = '/// workspace: proje · 12 dosya\n/// src/a.ts, src/b.ts';
    expect(stripSysMarks(input)).toBe('workspace: proje · 12 dosya\nsrc/a.ts, src/b.ts');
  });

  it('boş satır homojenliği bozmaz', () => {
    expect(stripSysMarks('/// başlık\n\n/// ikinci')).toBe('başlık\n\nikinci');
  });

  it('karışık blokta gerçek içerik olan `///` korunur (kod çıktısı)', () => {
    // Rust/TS doc-comment satırları gerçek içeriktir; silinemez.
    const input = '/// oluşturuldu: lib.rs\nfn main() {\n    /// doc yorumu\n}';
    expect(stripSysMarks(input)).toBe('oluşturuldu: lib.rs\nfn main() {\n    /// doc yorumu\n}');
  });

  it('karışık blokta tam satır başındaki `///` de korunur', () => {
    const input = '/// önizleme\na\n/// doc';
    expect(stripSysMarks(input)).toBe('önizleme\na\n/// doc');
  });

  it('boş içerik güvenle döner', () => {
    expect(stripSysMarks('')).toBe('');
    expect(stripSysMarks('///')).toBe('');
  });

  it('diff önizlemesinin `///` sonlandırıcısına dokunmaz (yalnız ilk satır temizlenir)', () => {
    const input = '--- a.ts (önizleme)\n@@ -1 +1 @@\n-eski\n+yeni\n\n/// onay için: /apply p1';
    // Blok homojen değil → sonraki satırlar korunur.
    expect(stripSysMarks(input)).toBe(input);
  });
});
