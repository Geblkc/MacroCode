import { isTauri } from './tauri';

/**
 * Dış bağlantıyı açar: Tauri'de opener plugin'i üzerinden (sistem tarayıcısı),
 * tarayıcıda yeni sekmede. Düz `target="_blank"` anchor'ları Tauri webview'de
 * tanımsız pencere davranışına yol açtığı için tüm dış linkler buradan geçer.
 */
export async function openExternal(url: string): Promise<boolean> {
  if (!url) return false;
  if (isTauri()) {
    try {
      const { openUrl } = await import('@tauri-apps/plugin-opener');
      await openUrl(url);
      return true;
    } catch {
      // Plugin kullanılamıyorsa tarayıcı yoluna düş.
    }
  }
  return !!window.open(url, '_blank', 'noopener,noreferrer');
}
