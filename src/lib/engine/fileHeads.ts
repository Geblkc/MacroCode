/**
 * Faz C — Haritaya **dosya başı özetleri** ekleme (saf, FS erişimi yok).
 *
 * **Sorun:** `[proje]` haritası yalnızca yolları listeliyordu
 * (`- src/lib/engine/tokens.ts`). Model bir dosyanın ne içerdiğini bilmediği
 * için önce `read_file` çağırıyor, çoğu zaman da yanlış dosyayı okuyordu.
 * Her yanlış okuma = bir tur + tam dosya token'ı.
 *
 * Bu modül her dosya için **tek satırlık** bir özet çıkarır (dışa aktarılan
 * semboller / ilk başlık / ilk açıklama satırı). Maliyet: dosya başına ~40
 * satır okuma (tek `read_files_batch` IPC'si) + haritada ~15 token.
 *
 * Tasarım kuralları:
 * - **Deterministik** ve saf: aynı içerik → aynı özet (test edilebilir).
 * - **Ucuz**: regex taraması, tam parse yok; dosya başından `HEAD_SCAN_LINES`
 *   satırdan fazlası okunmaz.
 * - **Sınırlı**: tek satır `HEAD_MAX_CHARS`'ı, toplam `headsBudgetFor()`'u aşmaz.
 */

/** Tek bir dosya özet satırının azami uzunluğu. */
export const HEAD_MAX_CHARS = 90;
/** Dosyadan özet için okunacak azami satır sayısı (IPC `limit`). */
export const HEAD_SCAN_LINES = 60;
/** Özetlenecek azami dosya sayısı (IPC tek turda kalsın). */
export const HEAD_MAX_FILES = 40;

const CODE_EXT =
  /\.(ts|tsx|js|jsx|mjs|cjs|rs|py|go|java|kt|kts|swift|c|h|cc|cpp|hpp|rb|php|cs|scala|sh|bash|zsh|sql|lua|ex|exs|dart|vue|svelte|json|toml|yaml|yml)$/i;
const DOC_EXT = /\.(md|mdx|txt)$/i;
/**
 * Özet çıkarmaya değmeyen dosyalar (gürültü veya üretilmiş).
 * `.min.`/`.map` **uzantıdan önce** de gelebilir (`a.min.js`) → ayrı desen.
 */
const SKIP_EXT = /\.(lock|snap|log|svg|png|jpe?g|gif|webp|ico|pdf|woff2?|ttf)$/i;
const SKIP_INFIX = /\.(min|map|bundle|chunk)\./i;

/** Dosya başı özeti mantıklı mı? (haritadaki hangi dosyalar için okuma yapılır) */
export function isHeadWorthy(path: string): boolean {
  if (!path) return false;
  if (SKIP_EXT.test(path) || SKIP_INFIX.test(path)) return false;
  // Kilit dosyaları (`package-lock.json`, `Cargo.lock`, `pnpm-lock.yaml`).
  if (/(^|\/)[\w.-]*lock\.(json|ya?ml)$/i.test(path)) return false;
  // `.d.ts` üretilmiştir.
  if (/\.d\.ts$/i.test(path)) return false;
  if (/(^|\/)(node_modules|dist|build|target|\.git)\//.test(path)) return false;
  return CODE_EXT.test(path) || DOC_EXT.test(path);
}

/**
 * Özetlenecek dosyaları seçer.
 *
 * Girdi **zaten öncelik sırasına göre** gelmelidir (`prioritizeFiles`);
 * sıra korunur (model önce en önemli dosyaların özetini görsün).
 * Testler ve `.md` dosyaları da bilgi taşır → dışlanmaz, sıraları korunur.
 */
export function selectHeadCandidates(paths: string[], limit = HEAD_MAX_FILES): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const p of paths) {
    if (out.length >= limit) break;
    if (seen.has(p) || !isHeadWorthy(p)) continue;
    seen.add(p);
    out.push(p);
  }
  return out;
}

/** Dosya başı özeti için IPC `limit` değeri (satır). */
export function headReadLimit(): number {
  return HEAD_SCAN_LINES;
}

/**
 * Toplam özet bütçesi (karakter). Harita bütçesinin bir parçasıdır:
 * harita metninin tamamı `maxChars`'ı aşmamalı, özetler bunun
 * en fazla %50'sini kullanır (yol listesi her zaman görünür kalsın).
 */
export function headsBudgetFor(maxChars: number): number {
  return Math.max(0, Math.floor(Math.max(0, maxChars) * 0.5));
}

const TS_EXPORT_RE =
  /^\s*export\s+(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(?:function|class|const|let|var|interface|type|enum)\s+([A-Za-z_$][\w$]*)/gm;
const TS_EXPORT_LIST_RE = /^\s*export\s*\{([^}]*)\}/gm;
const RUST_PUB_RE =
  /^\s*pub(?:\s*\([^)]*\))?\s+(?:async\s+)?(?:unsafe\s+)?(?:extern\s+"[^"]+"\s+)?(?:fn|struct|enum|trait|mod|const|static|type)\s+([A-Za-z_]\w*)/gm;
const PY_DEF_RE = /^(?:async\s+)?(?:def|class)\s+([A-Za-z_]\w*)/gm;
const GO_DEF_RE = /^(?:func|type)\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)/gm;
const MD_HEAD_RE = /^#{1,3}\s+(.+?)\s*$/m;
const JSON_KEY_RE = /^\s*"([^"]+)"\s*:/gm;
const COMMENT_LINE_RE = /^\s*(?:\/\/+|#+|--+|\*+)\s*(\S.*)$/;

/** Yorum satırı mı (dil bağımsız, kaba)? */
function isCommentLine(line: string): boolean {
  const t = line.trim();
  return (
    t.startsWith('//') ||
    t.startsWith('#') ||
    t.startsWith('/*') ||
    t.startsWith('*') ||
    t.startsWith('--')
  );
}

/**
 * Baştaki açıklama bloğunu (license/başlık yorumu) tek satıra indirir.
 * Yalnızca dosyanın **ilk** yorum bloğu dikkate alınır; lisans metni gibi
 * uzun başlıklar ilk anlamlı satıra kırpılır.
 */
function leadingDescription(lines: string[]): string {
  for (let i = 0; i < lines.length && i < 12; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    // Shebang (`#!/bin/bash`) açıklama değildir → atlanır.
    if (line.startsWith('#!')) continue;
    // Dosya doğrudan kodla başlıyorsa açıklama yok.
    if (!isCommentLine(line)) return '';
    const m = COMMENT_LINE_RE.exec(line);
    const text = (m?.[1] ?? '').trim();
    if (text.length >= 8) return text;
  }
  return '';
}

function uniq(list: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const s of list) {
    if (!s || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
  }
  return out;
}

function symbolsOf(path: string, content: string): string[] {
  const found: string[] = [];
  if (/\.(ts|tsx|js|jsx|mjs|cjs)$/i.test(path)) {
    for (const m of content.matchAll(TS_EXPORT_RE)) found.push(m[1]);
    // `export { a, b as c }` — yalnızca açık adlar (alias'ın sol tarafı).
    for (const m of content.matchAll(TS_EXPORT_LIST_RE)) {
      for (const part of m[1].split(',')) {
        const name = part
          .trim()
          .split(/\s+as\s+/)[0]
          ?.trim();
        if (name && /^[A-Za-z_$][\w$]*$/.test(name)) found.push(name);
      }
    }
  } else if (/\.rs$/i.test(path)) {
    for (const m of content.matchAll(RUST_PUB_RE)) found.push(m[1]);
  } else if (/\.py$/i.test(path)) {
    for (const m of content.matchAll(PY_DEF_RE)) found.push(m[1]);
  } else if (/\.go$/i.test(path)) {
    for (const m of content.matchAll(GO_DEF_RE)) found.push(m[1]);
  } else if (/\.json$/i.test(path) || /\.(toml|yaml|yml)$/i.test(path)) {
    for (const m of content.matchAll(JSON_KEY_RE)) found.push(m[1]);
  }
  return uniq(found);
}

function clip(text: string, max = HEAD_MAX_CHARS): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

/**
 * Tek dosyanın baş özetini üretir (saf).
 *
 * Öncelik: dışa aktarılan semboller → ilk başlık/yorum → boş.
 * Semboller varsa **onlar** kullanılır (dosyanın API'si, açıklamasından daha
 * bilgilendirici); 4'ten fazlaysa `+N` ile kısaltılır.
 */
export function extractHeadSummary(path: string, content: string): string {
  const raw = content ?? '';
  if (!raw.trim()) return '';
  const lines = raw.split(/\r?\n/);

  if (DOC_EXT.test(path)) {
    const m = MD_HEAD_RE.exec(raw);
    if (m) return clip(m[1]);
  }

  const symbols = symbolsOf(path, raw);
  if (symbols.length > 0) {
    const shown = symbols.slice(0, 4).join(', ');
    const more = symbols.length > 4 ? ` +${symbols.length - 4}` : '';
    return clip(`${shown}${more}`);
  }

  const desc = leadingDescription(lines);
  if (desc) return clip(desc);
  // Son çare: ilk anlamlı satır (config dosyaları, kabuk betikleri).
  const first = lines.find((l) => l.trim().length >= 8);
  return first ? clip(first.trim()) : '';
}

/** Harita satırı: `- path · özet` (özet yoksa yalnız yol). */
export function formatHeadLine(path: string, summary: string): string {
  return summary ? `- ${path} · ${summary}` : `- ${path}`;
}

/**
 * Dosya başı özetlerini **bütçeye sığdırır** (saf).
 *
 * Girdi sırası korunur (öncelik sırası). Bütçe dolunca kalan dosyalar
 * özetsiz kalır — yol listesi yine de eksiksiz görünür (bilgi kaybı yok,
 * yalnızca "bonus" kesilir). Dönen `skipped` sayısı teşhis/log içindir.
 */
export function budgetHeads(
  entries: Array<{ path: string; summary: string }>,
  maxChars: number,
): { heads: Map<string, string>; usedChars: number; skipped: number } {
  const heads = new Map<string, string>();
  let used = 0;
  let skipped = 0;
  for (const e of entries) {
    if (!e.summary) continue;
    const extra = 3 + e.summary.length; // " · " + özet
    if (used + extra > maxChars) {
      skipped += 1;
      continue;
    }
    heads.set(e.path, e.summary);
    used += extra;
  }
  return { heads, usedChars: used, skipped };
}
