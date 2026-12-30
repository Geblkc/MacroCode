import type { ProviderId } from '@/types';
import { invoke, isTauri } from './tauri';

/**
 * Sağlayıcı anahtarları için platform deposu.
 *
 * - Tauri (Android/iOS/masaüstü): Rust `secret_*` komutları — uygulama veri
 *   dizinindeki `secrets.json` (Unix'te 0600; uygulama kum havuzu dışına çıkmaz).
 *   Android Keystore / iOS Keychain entegrasyonu sonraki adımda eklenecek.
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

export async function getSecret(provider: ProviderId): Promise<string> {
  if (isTauri()) {
    try {
      return (await invoke<string | null>('secret_get', { provider })) ?? '';
    } catch {
      return '';
    }
  }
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
