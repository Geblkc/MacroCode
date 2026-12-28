/**
 * Faz 10 — geçici terminal satırları (`extras`) için sınırlama (saf).
 *
 * `extras` oturum başına bellekte tutulur; eski sınır yalnız **satır
 * sayısıydı** (200). Her araç satırı 12 KB'a kadar çıktı taşıyabildiği için
 * tek bir oturum bile MB'larca yer kaplayabiliyordu. Burada satır sayısının
 * yanında toplam karakter bütçesi de uygulanır; en yeni satırlar korunur,
 * en eskiler atılır. Tek başına bütçeyi aşan son satır yine de tutulur
 * (kullanıcı son çıktıyı görmeli) — çıktı kırpma ayrı katmanın işidir.
 */
import type { ExtraLine } from '../types';

export const MAX_EXTRAS_PER_SESSION = 200;
/**
 * Oturum başına extras metin bütçesi (karakter). 200 satır × 12 KB'lık
 * araç çıktısı ~2.4M karaktere çıkabiliyordu; 400K (~0.8 MB UTF-16) yeterli
 * görünüm derinliği sağlar.
 */
export const MAX_EXTRAS_CHARS_PER_SESSION = 400_000;

/** Bir extras satırının bellekte kapladığı metin karakteri (yaklaşık). */
export function extraLineChars(line: ExtraLine | undefined | null): number {
  if (!line) return 0;
  let chars = typeof line.content === 'string' ? line.content.length : 0;
  const tool = line.tool;
  if (tool) {
    if (typeof tool.args === 'string') chars += tool.args.length;
    if (typeof tool.target === 'string') chars += tool.target.length;
    if (typeof tool.output === 'string') chars += tool.output.length;
  }
  if (Array.isArray(line.codeBlocks)) {
    for (const b of line.codeBlocks) {
      chars += (b?.code?.length ?? 0) + (b?.lang?.length ?? 0);
    }
  }
  return chars;
}

export interface CapExtrasOptions {
  maxLines?: number;
  maxChars?: number;
}

/**
 * En yeni satırları koruyarak satır sayısı + karakter bütçesine göre kırpar.
 * Dizi boşsa/sınır içindeyse **aynı** diziyi döner (gereksiz kopya yok).
 */
export function capExtras(
  lines: readonly ExtraLine[],
  options: CapExtrasOptions = {},
): ExtraLine[] {
  const maxLines = options.maxLines ?? MAX_EXTRAS_PER_SESSION;
  const maxChars = options.maxChars ?? MAX_EXTRAS_CHARS_PER_SESSION;
  if (lines.length === 0) return lines as ExtraLine[];
  let chars = 0;
  let start = lines.length;
  for (let i = lines.length - 1; i >= 0; i--) {
    const count = lines.length - i;
    if (count > maxLines) break;
    const lineChars = extraLineChars(lines[i]);
    if (count > 1 && chars + lineChars > maxChars) break;
    chars += lineChars;
    start = i;
  }
  return start === 0 ? (lines as ExtraLine[]) : lines.slice(start);
}
