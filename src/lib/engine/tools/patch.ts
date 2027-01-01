/**
 * Faz D — Güvenli yazma: önizleme + onaylı uygulama.
 * Doğrudan overwrite API'si yok; akış: propose -> preview -> approve -> apply.
 */
import { strArg } from '../toolspec';
import type { PendingPatch, ToolCall } from '../types';
import { createToolCallId } from '../types';
import { decideTool } from '../policy';
import { t } from '../../i18n/core';

const pending = new Map<string, PendingPatch>();

/**
 * İçerik hash'i (FNV-1a) — tazelik kontrolü için yeterli; kriptografik değil,
 * yalnız "dosya öneriden sonra değişti mi" sorusunu cevaplar.
 */
export function contentHash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/** Yama bayat mı: öneri anındaki içerikle güncel içerik aynı değilse evet. */
export function patchIsStale(patch: PendingPatch, currentContent: string): boolean {
  return patch.baseHash !== undefined && patch.baseHash !== contentHash(currentContent);
}

/** Basit satır diff'i: ortak prefix/suffix kırp, ortayı -/+ olarak göster. */
export function makePreview(path: string, oldText: string, newText: string): string {
  const a = oldText.replace(/\r\n/g, '\n').split('\n');
  const b = newText.replace(/\r\n/g, '\n').split('\n');
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (
    suf < a.length - pre &&
    suf < b.length - pre &&
    a[a.length - 1 - suf] === b[b.length - 1 - suf]
  ) {
    suf++;
  }
  const rem = a.slice(pre, a.length - suf);
  const add = b.slice(pre, b.length - suf);
  const head = [
    `--- ${path} (önizleme)`,
    `@@ -${pre + 1},${rem.length} +${pre + 1},${add.length} @@`,
  ];
  const MAX_PREVIEW_LINES = 200;
  const MAX_PREVIEW_CHARS = 400;
  const show = (lines: string[], sign: string) =>
    lines.slice(0, MAX_PREVIEW_LINES).map((l) => `${sign} ${l.slice(0, MAX_PREVIEW_CHARS)}`);
  const out = [...head, ...show(rem, '-'), ...show(add, '+')];
  if (rem.length > MAX_PREVIEW_LINES || add.length > MAX_PREVIEW_LINES) {
    out.push('…[diff preview truncated; full change will still be applied]');
  }
  if (rem.length === 0 && add.length === 0) out.push(t('tool.noChange'));
  return out.join('\n');
}

export function proposePatch(
  path: string,
  newContent: string,
  oldContent = '',
  root = '',
): PendingPatch {
  const p: PendingPatch = {
    id: createToolCallId(),
    path,
    content: newContent,
    preview: makePreview(path, oldContent, newContent),
    createdAt: Date.now(),
    baseHash: contentHash(oldContent),
    ...(root ? { root } : {}),
  };
  pending.set(p.id, p);
  // Bellek şişmesin: en fazla 10 bekleyen.
  while (pending.size > 10) {
    const first = pending.keys().next().value;
    if (!first) break;
    pending.delete(first);
  }
  return p;
}

export function listPending(): PendingPatch[] {
  return [...pending.values()];
}

export function takePending(id: string): PendingPatch | undefined {
  const p = pending.get(id);
  if (p) pending.delete(id);
  return p;
}

export function clearPending(): void {
  pending.clear();
}

import { getToolRuntime } from '../../runtime';

export interface SearchReplaceOptions {
  /** Aynı blok birden fazla geçiyorsa hepsini değiştir. */
  replaceAll?: boolean;
}

export interface SearchReplaceDetailedResult {
  content: string;
  /** 1 = birebir, 2 = CRLF uyumu, 3 = trailing whitespace, 4 = girinti/trim. */
  tier: 1 | 2 | 3 | 4;
  occurrences: number;
}

function lineNumbersOfOccurrences(haystack: string, needle: string): number[] {
  const lines: number[] = [];
  let from = 0;
  for (;;) {
    const idx = haystack.indexOf(needle, from);
    if (idx < 0) break;
    lines.push(haystack.slice(0, idx).split('\n').length);
    from = idx + Math.max(1, needle.length);
  }
  return lines;
}

function multipleMatchError(
  path: string,
  count: number,
  lines: number[],
  replaceAll?: boolean,
): Error {
  if (replaceAll) {
    return new Error(`aranılan kod bloğu ${path} içinde ${count} kez geçiyor.`);
  }
  const where =
    lines.length > 0
      ? ` (satır: ${lines.slice(0, 10).join(', ')}${lines.length > 10 ? ', …' : ''})`
      : '';
  return new Error(
    `aranılan kod bloğu ${path} içinde birden fazla kez (${count}) geçiyor${where}. ` +
      'Daha fazla çevreleyen satır ekleyerek tekilleştir veya replace_all=true kullan.',
  );
}

function replaceLineBlock(
  oldLines: string[],
  searchLines: string[],
  replaceText: string,
  path: string,
  mode: 'trimEnd' | 'trim',
  replaceAll: boolean,
  usesCrlf: boolean,
): SearchReplaceDetailedResult {
  const replaceLinesRaw = replaceText.split('\n');
  const matches: number[] = [];
  for (let i = 0; i <= oldLines.length - searchLines.length; i++) {
    let matched = true;
    for (let j = 0; j < searchLines.length; j++) {
      const a = mode === 'trimEnd' ? oldLines[i + j].trimEnd() : oldLines[i + j].trim();
      const b = mode === 'trimEnd' ? searchLines[j].trimEnd() : searchLines[j].trim();
      if (a !== b) {
        matched = false;
        break;
      }
    }
    if (matched) matches.push(i);
  }
  if (matches.length === 0) {
    throw new Error(
      `aranılan kod bloğu ${path} içinde bulunamadı. Lütfen read_file ile güncel içeriği kontrol et.`,
    );
  }
  if (matches.length > 1 && !replaceAll) {
    throw multipleMatchError(
      path,
      matches.length,
      matches.map((m) => m + 1),
    );
  }

  const adaptLines = (startLine: number): string[] => {
    if (mode === 'trimEnd') return replaceLinesRaw;
    // 4. kademe: hedef dosyanın girintisine uyarla.
    let targetIndent = '';
    let searchIndent = '';
    for (let j = 0; j < searchLines.length; j++) {
      if (searchLines[j].trim().length > 0) {
        targetIndent = oldLines[startLine + j].match(/^(\s*)/)?.[1] ?? '';
        searchIndent = searchLines[j].match(/^(\s*)/)?.[1] ?? '';
        break;
      }
    }
    return replaceLinesRaw.map((line) => {
      if (!line.trim()) return line;
      if (searchIndent && line.startsWith(searchIndent)) {
        return targetIndent + line.slice(searchIndent.length);
      }
      return line;
    });
  };

  const outLines: string[] = [];
  let cursor = 0;
  let replaced = 0;
  for (const startLine of matches) {
    outLines.push(...oldLines.slice(cursor, startLine));
    outLines.push(...adaptLines(startLine));
    cursor = startLine + searchLines.length;
    replaced++;
  }
  outLines.push(...oldLines.slice(cursor));
  const replacedText = outLines.join('\n');
  return {
    content: usesCrlf ? replacedText.replace(/\n/g, '\r\n') : replacedText,
    tier: mode === 'trimEnd' ? 3 : 4,
    occurrences: replaced,
  };
}

/**
 * Esnek ve çok kademeli arama-değiştirme motoru (toleranslı hunk eşleme).
 *
 * 1. Kademe: Birebir tam eşleşme (exact match).
 * 2. Kademe: Satır sonu uyumluluğu (\r\n CRLF ve \n LF farklarını tolere eder).
 * 3. Kademe: Satır sonu boşluk toleransı (trailing whitespace).
 * 4. Kademe: Girinti (indentation) ve tam satır trim toleransı (orijinal girinti korunur).
 *
 * Hangi kademenin kullanıldığı `tier` alanıyla döner; araç katmanı 2+ için
 * modele uyarı notu ekler.
 */
export function applySearchReplaceDetailed(
  oldText: string,
  search: string,
  replace: string,
  path: string,
  opts: SearchReplaceOptions = {},
): SearchReplaceDetailedResult {
  const replaceAll = opts.replaceAll === true;
  if (search.length === 0) {
    throw new Error('search boş olamaz (sonda ekleme için mode="append" kullan)');
  }

  // 1. Kademe: Birebir eşleşme (hızlı yol)
  const exactOccurrences = oldText.split(search).length - 1;
  if (exactOccurrences === 1) {
    // Fonksiyon replacement: `$&`, `$$`, `$1`, `$'` desenleri yorumlanmasın
    // (yoksa modelin yazdığı `$$` sessizce `$` olur — veri bozulması).
    return {
      content: oldText.replace(search, () => replace),
      tier: 1,
      occurrences: 1,
    };
  }
  if (exactOccurrences > 1) {
    if (!replaceAll) {
      throw multipleMatchError(
        path,
        exactOccurrences,
        lineNumbersOfOccurrences(oldText, search),
        replaceAll,
      );
    }
    return { content: oldText.split(search).join(replace), tier: 1, occurrences: exactOccurrences };
  }

  // 2. Kademe: Satır sonu uyumluluğu (\r\n vs \n)
  const usesCrlf = oldText.includes('\r\n');
  const normOld = oldText.replace(/\r\n/g, '\n');
  const normSearch = search.replace(/\r\n/g, '\n');
  const normReplace = replace.replace(/\r\n/g, '\n');

  const crlfOccurrences = normOld.split(normSearch).length - 1;
  if (crlfOccurrences === 1) {
    // Fonksiyon replacement (1. kademeyle aynı gerekçe): dolar desenleri korunur.
    const replaced = normOld.replace(normSearch, () => normReplace);
    return {
      content: usesCrlf ? replaced.replace(/\n/g, '\r\n') : replaced,
      tier: usesCrlf ? 2 : 1,
      occurrences: 1,
    };
  }
  if (crlfOccurrences > 1) {
    if (!replaceAll) {
      throw multipleMatchError(
        path,
        crlfOccurrences,
        lineNumbersOfOccurrences(normOld, normSearch),
        replaceAll,
      );
    }
    const replaced = normOld.split(normSearch).join(normReplace);
    return {
      content: usesCrlf ? replaced.replace(/\n/g, '\r\n') : replaced,
      tier: usesCrlf ? 2 : 1,
      occurrences: crlfOccurrences,
    };
  }

  // 3. ve 4. Kademe: satır bazlı eşleşme
  const oldLines = normOld.split('\n');
  const searchLines = normSearch.split('\n');
  if (searchLines.length <= oldLines.length) {
    // 3. Kademe
    const trimEndMatches: number[] = [];
    for (let i = 0; i <= oldLines.length - searchLines.length; i++) {
      let matched = true;
      for (let j = 0; j < searchLines.length; j++) {
        if (oldLines[i + j].trimEnd() !== searchLines[j].trimEnd()) {
          matched = false;
          break;
        }
      }
      if (matched) trimEndMatches.push(i);
    }
    if (trimEndMatches.length > 0) {
      if (trimEndMatches.length > 1 && !replaceAll) {
        throw multipleMatchError(
          path,
          trimEndMatches.length,
          trimEndMatches.map((m) => m + 1),
          replaceAll,
        );
      }
      return replaceLineBlock(
        oldLines,
        searchLines,
        normReplace,
        path,
        'trimEnd',
        replaceAll,
        usesCrlf,
      );
    }

    // 4. Kademe
    const fullTrimMatches: number[] = [];
    for (let i = 0; i <= oldLines.length - searchLines.length; i++) {
      let matched = true;
      for (let j = 0; j < searchLines.length; j++) {
        if (oldLines[i + j].trim() !== searchLines[j].trim()) {
          matched = false;
          break;
        }
      }
      if (matched) fullTrimMatches.push(i);
    }
    if (fullTrimMatches.length > 0) {
      if (fullTrimMatches.length > 1 && !replaceAll) {
        throw multipleMatchError(
          path,
          fullTrimMatches.length,
          fullTrimMatches.map((m) => m + 1),
          replaceAll,
        );
      }
      return replaceLineBlock(
        oldLines,
        searchLines,
        normReplace,
        path,
        'trim',
        replaceAll,
        usesCrlf,
      );
    }
  }

  // Hiçbir kademede eşleşme bulunamadı
  throw new Error(
    `aranılan kod bloğu ${path} içinde bulunamadı. Lütfen read_file ile güncel içeriği kontrol et.`,
  );
}

export function applySearchReplace(
  oldText: string,
  search: string,
  replace: string,
  path: string,
  opts: SearchReplaceOptions = {},
): string {
  return applySearchReplaceDetailed(oldText, search, replace, path, opts).content;
}

/**
 * Dosya içeriğini diskten güvenli ve tam (kesilmeden, 1MB'a kadar) okur.
 * Dosya yoksa/okunamıyorsa `null` döner (boş dosyadan ayırt edilebilsin).
 */
async function readOldFileSafe(
  root: string,
  path: string,
  readOld?: (path: string) => Promise<string>,
): Promise<string | null> {
  if (readOld) {
    try {
      return await readOld(path);
    } catch {
      return null;
    }
  }
  try {
    // Kesintisiz tam okuyucu. Kısmi okumaya DÜŞÜLMEZ: kısaltılmış içerikle
    // yama üretmek dosyanın geri kalanını sessizce siler.
    return await getToolRuntime().readFileFull(root, path);
  } catch {
    return null;
  }
}

/** Tool çağrısı: sadece önizleme üretir, dosyaya dokunmaz. */
export async function toolProposePatch(
  root: string,
  call: ToolCall,
  readOld?: (path: string) => Promise<string>,
): Promise<string> {
  const d = decideTool('propose_patch', call.args, 'manual');
  if (!d.allowed) throw new Error(d.reason ?? t('tool.forbiddenPath'));
  const path = strArg(call.args, 'path', '');
  if (!path || typeof call.args.content !== 'string') throw new Error('path ve content gerekli');
  const content = call.args.content;
  const old = (await readOldFileSafe(root, path, readOld)) ?? '';
  const p = proposePatch(path, content, old, root);
  return `${p.preview}\n\n/// onay için: /apply ${p.id}`;
}

interface EditOperation {
  mode?: unknown;
  search?: unknown;
  replace?: unknown;
  replaceAll?: unknown;
  start_line?: unknown;
  end_line?: unknown;
}

interface EditOutcome {
  content: string;
  note?: string;
}

function positiveInt(raw: unknown): number | null {
  return typeof raw === 'number' && Number.isFinite(raw) && raw >= 1 ? Math.floor(raw) : null;
}

function tierNote(tier: 1 | 2 | 3 | 4): string | undefined {
  if (tier === 1) return undefined;
  if (tier === 2) return 'matched with line-ending normalization (CRLF/LF)';
  if (tier === 3) return 'matched with trailing-whitespace tolerance';
  return 'matched with indentation/trim tolerance — verify the diff carefully';
}

/** Tek bir düzenleme işlemini bellekteki içeriğe uygular (diske yazmaz). */
export function applyEditOperation(oldText: string, op: EditOperation, path: string): EditOutcome {
  const mode = typeof op.mode === 'string' ? op.mode : 'replace';
  const replace = typeof op.replace === 'string' ? op.replace : '';
  const search = typeof op.search === 'string' ? op.search : '';

  if (mode === 'append') {
    if (replace.length === 0) throw new Error('append için replace gerekli');
    return { content: oldText + replace };
  }

  if (mode === 'replace_lines') {
    const start = positiveInt(op.start_line);
    const end = positiveInt(op.end_line);
    if (start === null || end === null || end < start) {
      throw new Error('replace_lines için geçerli start_line ve end_line gerekli (1-tabanlı)');
    }
    const oldLines = oldText.split('\n');
    if (start > oldLines.length) {
      throw new Error(`start_line (${start}) dosya satır sayısını (${oldLines.length}) aşıyor`);
    }
    if (end > oldLines.length) {
      throw new Error(`end_line (${end}) dosya satır sayısını (${oldLines.length}) aşıyor`);
    }
    const replacement = replace.length === 0 ? [] : replace.split('\n');
    const newLines = [...oldLines.slice(0, start - 1), ...replacement, ...oldLines.slice(end)];
    return { content: newLines.join('\n') };
  }

  if (mode !== 'replace') {
    throw new Error(`bilinmeyen edit modu: ${mode}`);
  }

  // Boş dosya / boş search → sonda ekleme (mevcut dosya içeriğini korur).
  if (search.length === 0) {
    if (oldText.length > 0) {
      throw new Error(
        'search boş: mevcut dosyada arama boş olamaz (sonda ekleme için mode="append" kullan)',
      );
    }
    return { content: replace };
  }

  const detailed = applySearchReplaceDetailed(oldText, search, replace, path, {
    replaceAll: op.replaceAll === true,
  });
  const note = tierNote(detailed.tier);
  return { content: detailed.content, ...(note ? { note } : {}) };
}

function parseEditOperations(args: Record<string, unknown>): EditOperation[] {
  if (Array.isArray(args.edits)) {
    const list = args.edits.filter(
      (e): e is EditOperation => !!e && typeof e === 'object' && !Array.isArray(e),
    );
    if (list.length === 0) throw new Error('edits boş olamaz');
    return list;
  }
  return [
    {
      mode: args.mode,
      search: args.search,
      replace: args.replace,
      replaceAll: args.replace_all ?? args.replaceAll,
      start_line: args.start_line,
      end_line: args.end_line,
    },
  ];
}

/** Blok bazlı düzenleme tool çağrısı (search_replace / append / replace_lines). */
export async function toolEditFile(
  root: string,
  call: ToolCall,
  readOld?: (path: string) => Promise<string>,
): Promise<string> {
  const d = decideTool('edit_file', call.args, 'manual');
  if (!d.allowed) throw new Error(d.reason ?? t('tool.forbiddenPath'));
  const path = strArg(call.args, 'path', '');
  if (!path) throw new Error('path gerekli');
  const ops = parseEditOperations(call.args);

  const old = await readOldFileSafe(root, path, readOld);
  if (old === null) {
    throw new Error(`dosya okunamadı veya yok: ${path}`);
  }
  if (typeof call.args.base_hash === 'string' && call.args.base_hash.length > 0) {
    const currentHash = contentHash(old.replace(/\r\n/g, '\n'));
    if (currentHash !== call.args.base_hash) {
      throw new Error(
        `dosya okunduktan sonra değişti: ${path} (base_hash uyuşmuyor) — read_file ile güncel içeriği okuyup yeniden dene`,
      );
    }
  }

  // Tüm işlemler önce bellekte uygulanır; herhangi biri hata verirse hiçbiri
  // diske yazılmaz (atomik çoklu düzenleme).
  let next = old;
  const notes: string[] = [];
  for (let i = 0; i < ops.length; i++) {
    const prefix = ops.length > 1 ? `edit #${i + 1}: ` : '';
    try {
      const outcome = applyEditOperation(next, ops[i], path);
      next = outcome.content;
      if (outcome.note) notes.push(`${prefix}${outcome.note}`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      throw new Error(
        ops.length > 1 ? `edit #${i + 1} başarısız, hiçbir değişiklik uygulanmadı: ${msg}` : msg,
      );
    }
  }

  const p = proposePatch(path, next, old, root);
  const noteBlock = notes.length > 0 ? `[edit_file note: ${notes.join('; ')}]\n` : '';
  return `${noteBlock}${p.preview}\n\n/// onay için: /apply ${p.id}`;
}

/**
 * Onaylanmış patch'i uygular (tek kullanımlık id).
 *
 * Tazelik kontrolü: yama üretildikten sonra dosya başkası tarafından
 * değiştirilmişse yama eski içeriğe dayalıdır — sessizce üzerine yazmak
 * yerine reddedilir; çağıran güncel içeriği okuyup yeniden önermelidir.
 */
export async function applyPendingPatch(
  root: string,
  id: string,
  readOld?: (path: string) => Promise<string>,
): Promise<string> {
  const p = takePending(id);
  if (!p) throw new Error(`bekleyen yama bulunamadı: ${id}`);
  // Faz 10 (D2a): yama başka bir workspace'te üretilmişse uygulanmaz.
  // (Aynı göreli yol yeni kökte farklı bir dosyayı ezebilirdi.)
  if (p.root && root && p.root !== root) {
    throw new Error(`yama farklı workspace için: ${p.root} ≠ ${root} · /root değişti, yama iptal`);
  }
  if (p.baseHash !== undefined) {
    const current = (await readOldFileSafe(root, p.path, readOld)) ?? '';
    if (patchIsStale(p, current)) {
      throw new Error(
        `dosya değişti: ${p.path} · yama öneriden sonra başka bir yazmayla güncellendi — ` +
          'read_file ile güncel içeriği alıp yamayı yeniden öner',
      );
    }
  }
  await getToolRuntime().applyPatch(root, p.path, p.content);
  return `/// uygulandı: ${p.path}`;
}

/** Son veya belirtilen yamayı geri alır (yalnızca Tauri masaüstünde). */
export async function undoLastPatch(root: string, backupId?: string): Promise<string> {
  if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) {
    throw new Error("undo_patch yalnızca Tauri'de çalışır");
  }
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<string>('undo_patch', { root, backupId: backupId || null });
}
