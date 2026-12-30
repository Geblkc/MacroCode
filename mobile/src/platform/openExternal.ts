import { isTauri } from './tauri';

/** Dış bağlantıyı sistem tarayıcısında açar (Tauri'de opener plugin'i). */
export async function openExternal(url: string): Promise<void> {
  if (!/^https?:\/\//i.test(url)) return;
  if (isTauri()) {
    try {
      const { openUrl } = await import('@tauri-apps/plugin-opener');
      await openUrl(url);
      return;
    } catch {
      // plugin yoksa pencereye düş
    }
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}
