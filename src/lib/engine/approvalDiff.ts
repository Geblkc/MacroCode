/**
 * Onay kartı için saf satır bazlı diff üretimi.
 *
 * `edit_file` (search → replace), `write_file` (yeni dosya) ve `propose_patch`
 * (mevcut dosya → yeni içerik) çağrılarında eklenen/silinen satırları
 * kırmızı/yeşil göstermek için kullanılır. React/store/i18n bağımlılığı yoktur.
 */

export type ApprovalDiffKind = 'ctx' | 'add' | 'del';

export interface ApprovalDiffRow {
  kind: ApprovalDiffKind;
  /** Eski dosyadaki 1 tabanlı satır numarası (eklenen satırlarda `null`). */
  oldNo: number | null;
  /** Yeni dosyadaki 1 tabanlı satır numarası (silinen satırlarda `null`). */
  newNo: number | null;
  text: string;
}

export interface ApprovalDiffResult {
  rows: ApprovalDiffRow[];
  added: number;
  deleted: number;
}

/** Onay kartında varsayılan gösterilen diff satırı sayısı. */
export const APPROVAL_DIFF_PREVIEW_LINES = 200;

export interface ApprovalDiffView {
  rows: ApprovalDiffRow[];
  hidden: number;
  togglable: boolean;
}

/** Uzun diff'i ilk `APPROVAL_DIFF_PREVIEW_LINES` satıra indirger. */
export function approvalDiffView(diff: ApprovalDiffResult, expanded: boolean): ApprovalDiffView {
  const togglable = diff.rows.length > APPROVAL_DIFF_PREVIEW_LINES;
  if (!togglable || expanded) return { rows: diff.rows, hidden: 0, togglable };
  return {
    rows: diff.rows.slice(0, APPROVAL_DIFF_PREVIEW_LINES),
    hidden: diff.rows.length - APPROVAL_DIFF_PREVIEW_LINES,
    togglable,
  };
}

/** Metni satırlara böler; CRLF normalize edilir, son satır sonu yok sayılır. */
export function splitDiffLines(text: string): string[] {
  if (!text) return [];
  const normalized = text.replace(/\r\n?/g, '\n').replace(/\n$/, '');
  if (normalized === '') return [];
  return normalized.split('\n');
}

/** LCS tablosu için üst sınır — çok büyük dosyalarda basit değiştirmeye düşer. */
const MAX_LCS_CELLS = 4_000_000;

/**
 * İki metni satır bazlı karşılaştırır (LCS). Ortak satırlar bağlam (`ctx`),
 * eski metinde olup yenide olmayanlar `del`, yenide olup eskide olmayanlar
 * `add` olarak döner. Satır numaraları 1 tabanlıdır.
 */
export function lineDiff(oldText: string, newText: string): ApprovalDiffResult {
  const a = splitDiffLines(oldText);
  const b = splitDiffLines(newText);

  if (a.length === 0) {
    return {
      rows: b.map((text, i) => ({ kind: 'add', oldNo: null, newNo: i + 1, text })),
      added: b.length,
      deleted: 0,
    };
  }
  if (b.length === 0) {
    return {
      rows: a.map((text, i) => ({ kind: 'del', oldNo: i + 1, newNo: null, text })),
      added: 0,
      deleted: a.length,
    };
  }

  if (a.length * b.length > MAX_LCS_CELLS) {
    return {
      rows: [
        ...a.map((text, i) => ({ kind: 'del' as const, oldNo: i + 1, newNo: null, text })),
        ...b.map((text, i) => ({ kind: 'add' as const, oldNo: null, newNo: i + 1, text })),
      ],
      added: b.length,
      deleted: a.length,
    };
  }

  const n = a.length;
  const m = b.length;
  // dp[i][j] = a[i..] ve b[j..] arasındaki LCS uzunluğu.
  const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const rows: ApprovalDiffRow[] = [];
  let added = 0;
  let deleted = 0;
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      rows.push({ kind: 'ctx', oldNo: i + 1, newNo: j + 1, text: a[i] });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      rows.push({ kind: 'del', oldNo: i + 1, newNo: null, text: a[i] });
      deleted += 1;
      i += 1;
    } else {
      rows.push({ kind: 'add', oldNo: null, newNo: j + 1, text: b[j] });
      added += 1;
      j += 1;
    }
  }
  while (i < n) {
    rows.push({ kind: 'del', oldNo: i + 1, newNo: null, text: a[i] });
    deleted += 1;
    i += 1;
  }
  while (j < m) {
    rows.push({ kind: 'add', oldNo: null, newNo: j + 1, text: b[j] });
    added += 1;
    j += 1;
  }
  return { rows, added, deleted };
}
