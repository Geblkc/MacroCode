/**
 * Headless CLI paketi için Tauri çekirdeği yerine geçen stub.
 *
 * Build sırasında `@tauri-apps/api/core` bu modüle alias'lanır; CLI'nin
 * çalışma yolunda Tauri çağrıları hiç kullanılmaz, ama statik import'lar
 * pakette bulunmak zorundadır. Çağrılırsa açık hata fırlatır.
 */
export class Channel<T> {
  constructor(public readonly onmessage?: (message: T) => void) {}
}

export async function invoke<T>(cmd: string, _args?: Record<string, unknown>): Promise<T> {
  throw new Error(`Tauri komutu headless CLI'da kullanılamaz: ${cmd}`);
}
