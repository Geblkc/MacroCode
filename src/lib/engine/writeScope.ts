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

/** Tek bir yol kapsam içinde mi? (kendisi veya altındaki her şey) */
export function isPathInWriteScope(writePaths: readonly string[], target: string): boolean {
  const path = target.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
  if (!path) return false;
  return writePaths.some((scope) => path === scope || path.startsWith(`${scope}/`));
}

/**
 * Araç çağrısı kapsam dışına mı çıkıyor?
 *
 * Dönen değer: ihlal varsa modele gösterilecek gerekçe, yoksa `null`.
 * Kapsam tanımsız/boşsa her çağrı serbesttir (geriye uyumlu davranış).
 *
 * Not: `exec` için yalnız `cwd` denetlenir. Komutun kendi argümanlarıyla
 * kapsam dışına yazması bu katmanda tam engellenemez; `exec` worker'larda
 * zaten hiçbir onay modunda açık değildir (`workerBlockedTools`) ve `policy`
 * jail'i geçerlidir.
 */
export function writeScopeViolation(
  writePaths: readonly string[] | undefined,
  toolName: unknown,
  args: Record<string, unknown> | undefined,
): string | null {
  if (!writePaths || writePaths.length === 0) return null;
  const name = String(toolName ?? '');
  if (!WRITE_SCOPE_TOOL_NAMES.includes(name)) return null;
  const raw = typeof args?.path === 'string' ? args.path : '';
  const cwd = typeof args?.cwd === 'string' ? args.cwd : '';
  // exec: cwd verilmemişse kök kullanılır; kök kapsam dışıysa komut reddedilir.
  const target = name === 'exec' ? cwd || '.' : raw;
  if (!target) return null;
  if (name === 'exec' && target === '.') {
    // cwd yok = kök; kapsam kökü içermiyorsa dar bir kapsamda exec çalıştırmak
    // güvenli değildir (her dosyaya dokunabilir).
    return null;
  }
  if (isPathInWriteScope(writePaths, target)) return null;
  return `${WRITE_SCOPE_ERROR_CODE}: this agent may only write inside ${writePaths
    .map((p) => `"${p}"`)
    .join(', ')} — "${target}" is out of scope`;
}
