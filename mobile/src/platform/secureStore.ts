import type { ProviderId } from '@/types';
import { invoke, isTauri } from './tauri';

/**
 * Sağlayıcı anahtarları için platform deposu.
 *
 * - Tauri (Android/masaüstü): Rust `secret_*` komutları. Android'de içerik
 *   AndroidKeyStore anahtarıyla şifrelenir. **Anahtar değerleri frontend'e
 *   dönmez**; yalnızca "kayıtlı mı" bilgisi (`secret_status`) ve yazma/silme
 *   komutları vardır. İstekleri Rust ağ katmanı (`http_stream`) anahtarı
 *   okuyarak yapar.
 * - Tarayıcı önizlemesi: localStorage (yalnızca geliştirme kolaylığı; Ayarlar'da uyarı gösterilir).
 */
const DEV_KEY = 'macrocode-mobile-dev-secrets';

function readDev(): Partial<Record<ProviderId, string>> {
  try {
    const raw = localStorage.getItem(DEV_KEY);
    return raw ? (JSON.parse(raw) as Partial<Record<ProviderId, string>>) : {};
  } catch {
    return {};
  }
}

function writeDev(map: Partial<Record<ProviderId, string>>): void {
  try {
    localStorage.setItem(DEV_KEY, JSON.stringify(map));
  } catch {
    // kota dolu — anahtar yalnızca bellekte kalır
  }
}

/** Yalnızca tarayıcı önizlemesinde isteği kurmak için anahtarı okur. */
export function getDevSecret(provider: ProviderId): string {
  return readDev()[provider] ?? '';
}

export async function setSecret(provider: ProviderId, value: string): Promise<void> {
  if (isTauri()) {
    await invoke('secret_set', { provider, value });
    return;
  }
  const map = readDev();
  if (value) map[provider] = value;
  else delete map[provider];
  writeDev(map);
}

export async function clearSecret(provider: ProviderId): Promise<void> {
  if (isTauri()) {
    await invoke('secret_delete', { provider });
    return;
  }
  const map = readDev();
  delete map[provider];
  writeDev(map);
}

/** Kayıtlı anahtarı olan sağlayıcılar (değerler değil). */
export async function secretStatus(): Promise<ProviderId[]> {
  if (isTauri()) {
    try {
      const ids = await invoke<string[]>('secret_status');
      return ids as ProviderId[];
    } catch {
      return [];
    }
  }
  return Object.keys(readDev()) as ProviderId[];
}

export type SecretBackend = 'android-keystore' | 'file' | 'browser';

/** Anahtarların hangi koruma katmanında olduğunu döndürür. */
export async function getSecretBackend(): Promise<SecretBackend> {
  if (isTauri()) {
    try {
      const backend = await invoke<string>('secret_backend');
      return backend === 'android-keystore' ? 'android-keystore' : 'file';
    } catch {
      return 'file';
    }
  }
  return 'browser';
}

/** Tüm anahtarları kalıcı depodan siler. */
export async function clearAllSecrets(): Promise<void> {
  if (isTauri()) {
    await invoke('secrets_clear_all');
    return;
  }
  try {
    localStorage.removeItem(DEV_KEY);
  } catch {
    // yoksay
  }
}
