//! Pencere denetim komutları (tam ekran geçişi).
//!
//! JS `getCurrentWindow().setFullscreen()` / `isFullscreen()` çağrıları Tauri v2
//! ACL'sine tabidir; capability güncellenmemiş bir pakette sessizce reddedilir.
//! Bu komutlar uygulama komutu olarak çalışır ve pencere durumunu doğrudan
//! native taraftan yönetir.

use tauri::WebviewWindow;

#[tauri::command]
pub fn window_is_fullscreen(window: WebviewWindow) -> Result<bool, String> {
    window.is_fullscreen().map_err(|e| e.to_string())
}

#[tauri::command]
pub fn window_set_fullscreen(window: WebviewWindow, fullscreen: bool) -> Result<(), String> {
    window.set_fullscreen(fullscreen).map_err(|e| e.to_string())
}
