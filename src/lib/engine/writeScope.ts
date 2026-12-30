/**
 * A2 — worker yazma kapsamı (`AgentProfile.writePaths`).
 *
 * Neden: yazma kilidi (`writeLock.ts`) yazmaları **sıralar**, ama bir worker'ın
 * kökün tamamına yazabilmesini engellemez. Koordinatör "bu ajan yalnız
 * `src/lib/engine/` altına yazsın" diyebilmeli; kapsam dışı bir çağrı
 * **onayla da geçmemeli** (worker onay isteyemez, bu yüzden ikinci savunma
 * hattı araç kapısında kurulur).
 *
 * Saf modül: React/store bağımlılığı yok. `policy.isPathSafe` (jail) ile
 * birlikte çalışır — buradaki kontrol onun **üzerine** eklenir.
 */
import { isPathSafe } from './policy';

/** Kapsam denetimine giren araçlar (yol taşıyan yazma/çalıştırma araçları). */
export const WRITE_SCOPE_TOOL_NAMES: readonly string[] = [
  'write_file',
  'edit_file',
  'propose_patch',
  'exec',
];

/** Kapsam ihlalinde modele dönen hata kodu. */
export const WRITE_SCOPE_ERROR_CODE = 'tool_out_of_scope';

/**
 * Kullanıcı/profil girdisinden gelen yazma kapsamını güvenli hale getirir.
 *
 * - Yol ayırıcı normalize edilir, baştaki `./` ve sondaki `/` atılır.
 * - `policy.isPathSafe` ile aynı yol güvenliği (mutlak yol, `..`, `.git` gibi
 *   bloklu dizinler) uygulanır — güvensiz girdi sessizce atılır.
 * - Boş liste → `undefined` (kapsam yok = kökün tamamı, geriye uyumlu).
 */
export function normalizeWritePaths(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const path = item.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
    if (!path) continue;
    if (!isPathSafe(path)) continue;
    if (!out.includes(path)) out.push(path);
  }
  return out.length > 0 ? out : undefined;
}

/** Yolu karşılaştırma biçimine getirir (`./` öneki ve sondaki `/` atılır). */
function normalizeTarget(raw: string): string {
  return raw.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
}

/** Kapsam listesini hata mesajı biçiminde yazar. */
function scopeList(writePaths: readonly string[]): string {
  return writePaths.map((p) => `"${p}"`).join(', ');
}

/** Tek bir yol kapsam içinde mi? (kendisi veya altındaki her şey) */
export function isPathInWriteScope(writePaths: readonly string[], target: string): boolean {
  const path = normalizeTarget(target);
  if (!path) return false;
  return writePaths.some((scope) => path === scope || path.startsWith(`${scope}/`));
}

/**
 * Araç çağrısı kapsam dışına mı çıkıyor?
 *
 * Dönen değer: ihlal varsa modele gösterilecek gerekçe, yoksa `null`.
 * Kapsam tanımsız/boşsa her çağrı serbesttir (geriye uyumlu davranış).
 *
 * `exec` sıkılaştırması: kapsam tanımlıyken `exec` **kapsam içi bir `cwd`
 * vermek zorundadır**. `cwd` yoksa (ya da kökü gösteriyorsa) komut kökte
 * koşar ve kapsam dışındaki dosyalara dokunabilir — bu yüzden çağrı onaydan
 * önce reddedilir. `cwd` içindeki `..` bileşeni de reddedilir (kapsamdan
 * kaçış). Kapsam içi `cwd` serbesttir.
 *
 * Sınır: `exec` için yalnız `cwd` denetlenir; komutun kendi argümanlarıyla
 * (ör. `> ../disari.txt`) kapsam dışına yazması bu katmanda tam
 * engellenemez — `policy` jail'i ve komut onayı ikinci savunma hattıdır.
 */
export function writeScopeViolation(
  writePaths: readonly string[] | undefined,
  toolName: unknown,
  args: Record<string, unknown> | undefined,
): string | null {
  if (!writePaths || writePaths.length === 0) return null;
  const name = String(toolName ?? '');
  if (!WRITE_SCOPE_TOOL_NAMES.includes(name)) return null;

  if (name === 'exec') {
    const cwd = normalizeTarget(typeof args?.cwd === 'string' ? args.cwd : '');
    if (!cwd || cwd === '.') {
      // cwd yok = kök; dar kapsamda kökte komut çalıştırmak güvenli değildir.
      return (
        `${WRITE_SCOPE_ERROR_CODE}: exec must be called with an explicit "cwd" inside ` +
        `${scopeList(writePaths)} — the workspace root (".") is out of scope`
      );
    }
    if (cwd.split('/').includes('..')) {
      return (
        `${WRITE_SCOPE_ERROR_CODE}: exec cwd "${cwd}" may not contain ".." ` +
        `(this agent may only write inside ${scopeList(writePaths)})`
      );
    }
    if (isPathInWriteScope(writePaths, cwd)) return null;
    return (
      `${WRITE_SCOPE_ERROR_CODE}: this agent may only write inside ` +
      `${scopeList(writePaths)} — "${cwd}" is out of scope`
    );
  }

  // Yol taşımayan yazma çağrısı: `policy` zaten reddeder.
  const raw = typeof args?.path === 'string' ? args.path : '';
  if (!raw) return null;
  if (isPathInWriteScope(writePaths, raw)) return null;
  return `${WRITE_SCOPE_ERROR_CODE}: this agent may only write inside ${scopeList(
    writePaths,
  )} — "${raw}" is out of scope`;
}
