import { describe, expect, it } from 'vitest';
import { bootOwnsSelection, resolveBootActiveAfterDb, shouldApplyDbSnapshot } from './bootSession';

describe('bootOwnsSelection — boot sırasında kullanıcı seçimi korunur', () => {
  it('kullanıcı seçimi değiştirmediyse boot sahibidir', () => {
    expect(bootOwnsSelection('a', 'a')).toBe(true);
    expect(bootOwnsSelection(null, null)).toBe(true);
  });

  it('kullanıcı boot sırasında başka oturuma geçtiyse boot yazmaz', () => {
    // Açılışta aktif olan 'a' idi; kullanıcı 'b'ye tıkladı.
    expect(bootOwnsSelection('a', 'b')).toBe(false);
    // Açılışta hiç aktif oturum yoktu; kullanıcı bir oturuma geçti.
    expect(bootOwnsSelection(null, 'b')).toBe(false);
    // Açılışta bir oturum aktifti; kullanıcı seçimi temizledi (silme/arşiv).
    expect(bootOwnsSelection('a', null)).toBe(false);
  });
});

describe('resolveBootActiveAfterDb — DB anlık görüntüsü seçimi ezmez', () => {
  it('kullanıcı dokunmadıysa DB aktif oturumu kazanır (kalıcılık önceliği)', () => {
    expect(resolveBootActiveAfterDb('a', 'a', 'db-oturum')).toBe('db-oturum');
    expect(resolveBootActiveAfterDb(null, null, 'db-oturum')).toBe('db-oturum');
    // DB'de aktif oturum yoksa null kalır.
    expect(resolveBootActiveAfterDb('a', 'a', null)).toBeNull();
  });

  it('kullanıcı boot sırasında oturum değiştirdiyse seçimi korunur', () => {
    // Açılışta 'a' aktifti, kullanıcı 'b'ye tıkladı → 'b' kalır.
    expect(resolveBootActiveAfterDb('a', 'b', 'db-oturum')).toBe('b');
    // Açılışta aktif oturum yoktu, kullanıcı 'b'yi seçti → 'b' kalır.
    expect(resolveBootActiveAfterDb(null, 'b', 'db-oturum')).toBe('b');
  });
});

describe('shouldApplyDbSnapshot — DB anlık görüntüsü ne zaman uygulanır?', () => {
  const ids = ['db-1', 'db-2'];

  it('DB taze değilse hiç uygulanmaz (mevcut O7 kuralı korunur)', () => {
    expect(
      shouldApplyDbSnapshot({
        bootActiveId: 'a',
        currentActiveId: 'a',
        dbSessionIds: ids,
        dbFreshEnough: false,
      }),
    ).toBe(false);
  });

  it('kullanıcı seçim değiştirmediyse DB uygulanır', () => {
    expect(
      shouldApplyDbSnapshot({
        bootActiveId: 'a',
        currentActiveId: 'a',
        dbSessionIds: ids,
        dbFreshEnough: true,
      }),
    ).toBe(true);
  });

  it('kullanıcı DB’de bulunan bir oturumu seçtiyse liste yine tazelenir', () => {
    expect(
      shouldApplyDbSnapshot({
        bootActiveId: 'a',
        currentActiveId: 'db-2',
        dbSessionIds: ids,
        dbFreshEnough: true,
      }),
    ).toBe(true);
  });

  it('kullanıcı DB’de OLMAYAN bir oturumu seçtiyse liste ezilmez', () => {
    // Yalnız localStorage'da kalmış sohbet: DB anlık görüntüsü onu düşürürdü.
    expect(
      shouldApplyDbSnapshot({
        bootActiveId: 'a',
        currentActiveId: 'local-only',
        dbSessionIds: ids,
        dbFreshEnough: true,
      }),
    ).toBe(false);
  });

  it('aktif oturum yoksa DB listesi uygulanır (boş listeye düşülmez)', () => {
    expect(
      shouldApplyDbSnapshot({
        bootActiveId: 'a',
        currentActiveId: null,
        dbSessionIds: ids,
        dbFreshEnough: true,
      }),
    ).toBe(true);
  });
});
