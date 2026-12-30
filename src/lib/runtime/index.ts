/**
 * Runtime seçimi — tek giriş noktası.
 *
 * Varsayılan: Tauri ortamında `createTauriRuntime()`, aksi halde kayıtlı
 * runtime (headless CLI `setToolRuntime(createNodeRuntime(...))` çağırır).
 * Testler bellek içi runtime enjekte edebilir.
 */
import { isTauri } from '../tauri';
import { createTauriRuntime } from './tauri';
import type { ToolRuntime } from './types';

export * from './types';
export { createTauriRuntime };

let override: ToolRuntime | null = null;
let tauriSingleton: ToolRuntime | null = null;

export function setToolRuntime(runtime: ToolRuntime | null): void {
  override = runtime;
}

export function tryGetToolRuntime(): ToolRuntime | null {
  if (override) return override;
  if (isTauri()) return (tauriSingleton ??= createTauriRuntime());
  return null;
}

export function getToolRuntime(): ToolRuntime {
  const rt = tryGetToolRuntime();
  if (rt) return rt;
  throw new Error(
    "araç runtime'ı ayarlanmadı · bu işlem yalnızca Tauri'de ve headless CLI'da çalışır (Node runtime)",
  );
}
