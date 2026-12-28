/**
 * Onay kartı diff'i için mevcut dosya içeriğini yakalar.
 *
 * `propose_patch` dosyayı tamamen değiştirdiği için gerçek eski/yeni farkı
 * ancak onay anında diskteki içerik okunarak üretilebilir. Okuma başarısızsa
 * (dosya yok, Tauri yok, yol izin dışı) `undefined` döner; UI tüm içeriği
 * yeşil eklenen satırlar olarak gösterir.
 */
import type { ToolCall } from './types';

const BASE_MAX_LINES = 20_000;

export async function captureApprovalBase(
  root: string,
  call: ToolCall,
): Promise<string | undefined> {
  if (call.name !== 'propose_patch') return undefined;
  const path = typeof call.args?.path === 'string' ? call.args.path : '';
  if (!root || !path) return undefined;
  if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return undefined;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    const out = await invoke<{ content: string; truncated?: boolean }>('read_file', {
      root,
      path,
      limit: BASE_MAX_LINES,
    });
    // Kısmen okunan dosya yanlış diff üretir → yalnız tam içerikle gerçek diff.
    if (out.truncated) return undefined;
    return typeof out.content === 'string' ? out.content : undefined;
  } catch {
    return undefined;
  }
}

/** Birden çok bekleyen çağrı için id → temel içerik haritası. */
export async function captureApprovalBases(
  root: string,
  calls: readonly ToolCall[],
): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const call of calls) {
    const base = await captureApprovalBase(root, call);
    if (base !== undefined) out[String(call.id)] = base;
  }
  return out;
}
