import type { ApiKeys, Model, Provider } from '../../types';

/**
 * Model görünürlüğü — **API anahtarı olmayan sağlayıcının modelleri listelenmez**.
 *
 * Kural:
 * - `ollama` → daima görünür (anahtar değil, URL gerekir).
 * - Diğer yerleşik sağlayıcılar → `apiKeys[provider]` boşsa gizli.
 * - Gizli sağlayıcı için arayüz "🔑 … — anahtar ekle" satırı gösterir.
 *
 * Mantık saf fonksiyonlarda tutulur (UI'dan bağımsız) → test edilebilir.
 */

/** Sağlayıcı için anahtar durumu. */
export function hasProviderKey(provider: Provider, apiKeys: ApiKeys | undefined): boolean {
  if (provider === 'ollama') return true;
  const key = apiKeys?.[provider];
  return typeof key === 'string' && key.trim().length > 0;
}

/**
 * Sağlayıcı kullanıcı tarafından kapatılmadı mı?
 *
 * Anahtar kayıtlı olsa bile sağlayıcı "kapalı" işaretlenebilir; bu durumda
 * model listelerinde görünmez ve istekler açık bir hatayla reddedilir.
 */
export function isProviderEnabled(provider: Provider, disabled: Provider[] | undefined): boolean {
  return !disabled?.includes(provider);
}

/**
 * Model listesi → anahtarı olmayan **veya kullanıcı tarafından kapatılmış**
 * sağlayıcıların modellerini gizler.
 */
export function visibleModels(
  models: Model[],
  apiKeys: ApiKeys | undefined,
  disabled?: Provider[],
): Model[] {
  return models.filter(
    (m) => isProviderEnabled(m.provider, disabled) && hasProviderKey(m.provider, apiKeys),
  );
}

/**
 * Anahtarı olmayan ama modeli bulunan sağlayıcılar (sıralı).
 * Arayüzde "anahtar ekle" satırı üretmek için kullanılır.
 */
export function hiddenProviders(
  models: Model[],
  apiKeys: ApiKeys | undefined,
  disabled?: Provider[],
): Provider[] {
  const seen = new Set<Provider>();
  for (const m of models) {
    // Kullanıcı tarafından kapatılan sağlayıcı "anahtar ekle" satırı olarak
    // gösterilmez — bilinçli olarak kapatılmıştır, anahtar eksiği değildir.
    if (!isProviderEnabled(m.provider, disabled)) continue;
    if (hasProviderKey(m.provider, apiKeys)) continue;
    seen.add(m.provider);
  }
  return [...seen];
}

/** Model id'si görünür listede var mı? */
export function isModelVisible(
  modelId: string,
  models: Model[],
  apiKeys: ApiKeys | undefined,
  disabled?: Provider[],
): boolean {
  return visibleModels(models, apiKeys, disabled).some((m) => m.id === modelId);
}

/**
 * Kullanılabilir (anahtarı olan ve kapatılmamış) ilk sağlayıcı.
 * Aktif sağlayıcı kapatıldığında güvenli geçiş hedefi bulmak için kullanılır.
 */
export function firstEnabledProvider(
  providerIds: Provider[],
  apiKeys: ApiKeys | undefined,
  disabled: Provider[] | undefined,
): Provider | null {
  for (const p of providerIds) {
    if (!isProviderEnabled(p, disabled)) continue;
    if (hasProviderKey(p, apiKeys)) return p;
  }
  return null;
}
