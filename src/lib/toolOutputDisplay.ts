/**
 * Araç/komut çıktılarının **sunum** yardımcıları.
 *
 * Ham çıktı (özellikle `exec`) işaretler ve ANSI kaçış kodları taşır; bunları
 * doğrudan `<pre>` içine basmak "ham metin" görünümü üretir. Bu modül çıktıyı
 * yalnız **ekranda** okunur hale getirir: işaretleri ayıklar, satır önizlemesi
 * ve ölçüler üretir. Kayıt (SQLite), modele giden bağlam ve ayrıştırıcılar
 * ham biçimi taşımaya devam eder.
 *
 * Saf fonksiyonlardır: React/store/i18n bağımlılığı yok.
 */

/** ANSI CSI (renk/imleç) ve OSC (başlık/hyperlink) dizileri. */
// eslint-disable-next-line no-control-regex
const ANSI_RE = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007]*(?:\u0007|\u001b\\)/g;

/** ANSI kaçış kodlarını temizler (renkler ekranda metin olarak görünmesin). */
export function stripAnsi(text: string): string {
  return text.replace(ANSI_RE, '');
}

/**
 * Çıktıyı görünüm için normalize eder:
 * ANSI temizliği, CRLF/CR → LF, NUL temizliği ve sondaki boşluklar.
 * Satır içi girinti korunur (kod/log hizası bozulmasın).
 */
export function normalizeOutput(text: string): string {
  return stripAnsi(text)
    .replace(/\r\n?/g, '\n')
    .split(String.fromCharCode(0))
    .join('')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n+$/, '');
}

/** `exec` çıktısının yapısal parçaları. */
export interface ExecParts {
  /** `[exit N]` başlığı yoksa `null` (exec dışı araç çıktısı). */
  exitCode: number | null;
  stdout: string;
  stderr: string;
}

/**
 * Rust `exec` çıktısını ayıklar.
 *
 * Üretim biçimi sabittir:
 *   `[exit N]\n<stdout>` ve stderr varsa `\n[stderr]\n<stderr>`.
 * Başlık yoksa tüm metin stdout kabul edilir (read_file, grep vb.).
 */
export function splitExecOutput(raw: string): ExecParts {
  const text = normalizeOutput(raw);
  const exitMatch = /^\[exit (-?\d+)\]\n?/.exec(text);
  if (!exitMatch) return { exitCode: null, stdout: text, stderr: '' };

  const exitCode = Number(exitMatch[1]);
  const rest = text.slice(exitMatch[0].length);

  // stdout sonu newline ile bitiyorsa işaretten önce iki newline olabilir.
  const stderrMatch = /\n\[stderr\]\n?/.exec(rest);
  if (!stderrMatch) return { exitCode, stdout: rest.trimEnd(), stderr: '' };

  const stdout = rest.slice(0, stderrMatch.index).trimEnd();
  const stderr = rest.slice(stderrMatch.index + stderrMatch[0].length).trimEnd();
  return { exitCode, stdout, stderr };
}

/** Çıktının satır ve bayt ölçüleri (boş çıktı → 0 satır). */
export function outputStats(text: string): { lines: number; bytes: number } {
  const normalized = text.length === 0 ? '' : text.replace(/\n+$/, '');
  return {
    lines: normalized.length === 0 ? 0 : normalized.split('\n').length,
    bytes: new TextEncoder().encode(text).byteLength,
  };
}

/** Bayt sayısını kısa, okunur biçime çevirir (`820 B`, `12.4 KB`). */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

/** Önizleme sonucu: gösterilen satırlar ve gizlenen satır sayısı. */
export interface LinePreview {
  lines: string[];
  hidden: number;
}

/**
 * Uzun çıktıyı ilk `max` satıra indirger. Gizlenen satır sayısı UI'da
 * "tümünü göster" düğmesi için kullanılır. Boş çıktı → boş dizi.
 */
export function previewLines(text: string, max: number): LinePreview {
  if (text.length === 0) return { lines: [], hidden: 0 };
  const lines = text.split('\n');
  if (!Number.isFinite(max) || max <= 0 || lines.length <= max) {
    return { lines, hidden: 0 };
  }
  return { lines: lines.slice(0, max), hidden: lines.length - max };
}

export type OutputKind = 'json' | 'diff' | 'text';

/** JSON pretty-print (geçersizse metni aynen döndürür). */
export function prettyJson(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

/** Çıktı türünü içerikten tahmin eder (yalnız sunum seçimi için). */
export function detectOutputKind(text: string): OutputKind {
  const trimmed = text.trim();
  if (!trimmed) return 'text';
  if (
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
  ) {
    try {
      JSON.parse(trimmed);
      return 'json';
    } catch {
      // JSON değil → diğer türlere düş.
    }
  }
  if (
    trimmed.startsWith('diff --git ') ||
    trimmed.startsWith('--- ') ||
    trimmed.startsWith('@@ ') ||
    /\n@@ -\d/.test(trimmed)
  ) {
    return 'diff';
  }
  return 'text';
}

/**
 * Araç türüne göre hedef kısaltma.
 *
 * Komut/plan metinleri yol gibi kısaltılmaz (`git diff src/...` bozulmasın);
 * yalnız dosya yolu taşıyan araçlarda ve `grep`/`glob` hedefinin yol
 * kısmında uygulanır.
 */
const PATH_TOOL_NAMES = new Set([
  'read_file',
  'read_files',
  'write_file',
  'edit_file',
  'propose_patch',
  'list_dir',
]);

function truncateTarget(target: string, max = 96): string {
  const oneLine = target.replace(/\s+/g, ' ').trim();
  return oneLine.length > max ? `${oneLine.slice(0, max - 1)}…` : oneLine;
}

export function compactToolTarget(name: string, target: string): string {
  if (!target) return '';
  if (name === 'grep' || name === 'glob') {
    const sep = target.indexOf(' · ');
    if (sep >= 0) {
      return `${target.slice(0, sep)} · ${compactTarget(target.slice(sep + 3))}`;
    }
    return truncateTarget(target);
  }
  if (PATH_TOOL_NAMES.has(name) || name.startsWith('lsp_')) {
    return compactTarget(target);
  }
  return truncateTarget(target);
}

/**
 * Uzun hedefleri kompakt biçime indirger.
 *
 * `src/components/agent/ToolStream.tsx` → `…/agent/ToolStream.tsx`
 * `pattern · src/components` → `pattern · …/components`
 * Tam olmayan düz metinler yalnız uzunluk sınırıyla kırpılır.
 */
export function compactTarget(target: string, maxSegments = 2): string {
  if (!target) return '';
  const compactPath = (path: string): string => {
    const normalized = path.replace(/\\/g, '/');
    if (!normalized.includes('/')) return normalized;
    const trailing = normalized.endsWith('/') ? '/' : '';
    const parts = normalized.replace(/\/+$/, '').split('/').filter(Boolean);
    if (parts.length <= maxSegments) return normalized;
    return `…/${parts.slice(-maxSegments).join('/')}${trailing}`;
  };

  const sep = target.indexOf(' · ');
  if (sep >= 0) {
    return `${target.slice(0, sep)} · ${compactPath(target.slice(sep + 3))}`;
  }
  return target.length > 96 ? `${target.slice(0, 95)}…` : compactPath(target);
}
