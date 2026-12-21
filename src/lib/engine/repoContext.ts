/**
 * Faz 9 (P9.1–P9.3) — Repo bağlamı.
 *
 * Agent bir workspace'e ilk girdiğinde projenin ne olduğunu bilmiyor; her şeyi
 * `list_dir`/`read_file` tool çağrılarıyla keşfetmek zorunda kalıyordu.
 * Bu modül bağlamı **bir kez** hazırlayıp system prompt'a `[proje]` bloğu olarak
 * ekler:
 *
 * - **Harita**: dosya listesi (öncelik sırasına göre: package.json → README →
 *   src/ → src-tauri/src/ → diğerleri), modelin context penceresine göre kırpılır.
 * - **Anahtar dosyalar**: `AGENTS.md` / `CLAUDE.md` / `README.md` (yoksa atlanır).
 * - **Kalıcı hafıza**: `.macrocode/context.md` (kullanıcının `/note` ile bıraktığı
 *   notlar) — sonraki oturumlarda da hatırlanır.
 *
 * Önbellek: aynı root + aynı dosya imzası için tekrar hazırlanmaz.
 */
import { prioritizeFiles, isIgnoredPath } from './context';
import { windowFor } from './tokens';
import {
  budgetHeads,
  extractHeadSummary,
  formatHeadLine,
  headReadLimit,
  headsBudgetFor,
  selectHeadCandidates,
} from './fileHeads';
import { logInfo } from '../logger';

export interface TreeEntry {
  path: string;
  size: number;
  /** Son değişiklik zamanı (Unix saniye); önbellek imzası için. */
  mtime?: number;
}

export interface RepoContext {
  root: string;
  /** `[proje]` bloğu (system prompt'a eklenir). */
  text: string;
  /** Haritadaki dosya sayısı (özet için). */
  fileCount: number;
  /** Okunan anahtar dosyalar. */
  keyFiles: string[];
  /** Kalıcı hafıza içeriği (yoksa boş). */
  memory: string;
  /** Faz C: haritaya eklenen dosya başı özeti sayısı. */
  heads?: number;
  /** Harita/okuma sırasında oluşan hata (yoksa null). */
  error: string | null;
}

/** Anahtar dosyalar (öncelik sırasıyla). */
export const KEY_FILES = ['AGENTS.md', 'CLAUDE.md', 'README.md'] as const;

/** Anahtar dosya başına karakter sınırı (system prompt maliyeti). */
export const KEY_FILE_MAX_CHARS = 2000;
/** Kalıcı notların system prompt'a giren karakter sınırı (son N karakter). */
export const MEMORY_MAX_CHARS = 4000;

const MEMORY_FILE = '.macrocode/context.md';

async function invokeRust<T>(cmd: string, args: Record<string, unknown>): Promise<T> {
  if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<T>(cmd, args);
  }
  throw new Error(`${cmd} yalnızca Tauri'de çalışır`);
}

/** Workspace dosya listesi (bloklu dizinler/secret dosyalar Rust tarafında elenir). */
export async function listTree(root: string, max = 400): Promise<TreeEntry[]> {
  return invokeRust<TreeEntry[]>('list_tree', { root, maxEntries: max });
}

/** Bir dosyanın içeriği (Rust `read_file`; hata → null). */
export async function readFileSafe(
  root: string,
  path: string,
  limit = 400,
): Promise<string | null> {
  try {
    const out = await invokeRust<{ content: string; truncated: boolean }>('read_file', {
      root,
      path,
      limit,
    });
    return out.content;
  } catch {
    return null;
  }
}

export interface BatchReadRequest {
  path: string;
  limit?: number;
  offset?: number;
  column?: number;
}

export interface BatchReadPage {
  content: string;
  truncated: boolean;
  next_offset?: number | null;
  next_column?: number | null;
  total_lines?: number | null;
  artifact?: boolean;
}

export interface BatchReadResult {
  path: string;
  error?: string;
  page: BatchReadPage | null;
}

/**
 * Faz 1 — batch IPC: birden çok dosyayı tek `read_files_batch` çağrısında okur.
 * Tek dosya hatası batch'i düşürmez; ilgili girdide `error` döner.
 */
export async function readFilesBatch(
  root: string,
  files: BatchReadRequest[],
): Promise<BatchReadResult[]> {
  if (files.length === 0) return [];
  return invokeRust<BatchReadResult[]>('read_files_batch', { root, files });
}

/** Kalıcı hafıza (`.macrocode/context.md`) — Rust `memory_read`. */
export async function readMemory(root: string): Promise<string> {
  try {
    return await invokeRust<string>('memory_read', { root });
  } catch {
    return '';
  }
}

/**
 * Harita metnini üretir (saf — test edilebilir).
 * `maxChars` sınırı aşılırsa dosya listesi kırpılır ve sayı belirtilir.
 *
 * **Faz C:** `heads` verilirse her satıra dosya başı özeti eklenir
 * (`- src/a.ts · foo, bar`). Özetler harita satırını **kısaltmaz**: yol her
 * zaman görünür, yalnızca aynı satıra açıklama eklenir; bütçe dolduğunda
 * yeni özet eklenmez (yol listesi korunur).
 */
export function buildMapText(
  paths: string[],
  maxChars: number,
  heads?: Map<string, string>,
): { text: string; fileCount: number; truncated: boolean } {
  const visible = paths.filter((p) => !isIgnoredPath(p));
  const ordered = prioritizeFiles(visible);
  const lines: string[] = [];
  let used = 0;
  let truncated = false;
  for (const p of ordered) {
    const summary = heads?.get(p);
    const line = summary ? formatHeadLine(p, summary) : `- ${p}`;
    if (used + line.length + 1 > maxChars) {
      truncated = true;
      break;
    }
    lines.push(line);
    used += line.length + 1;
  }
  const rest = ordered.length - lines.length;
  if (rest > 0) {
    lines.push(`- … +${rest} dosya daha`);
  }
  return { text: lines.join('\n'), fileCount: ordered.length, truncated };
}

/** `[proje]` bloğunu birleştirir (harita + anahtar dosyalar + hafıza). */
export function composeProjectBlock(ctx: {
  map: string;
  mapTruncated: boolean;
  fileCount: number;
  keyFiles: Array<{ path: string; content: string }>;
  memory: string;
}): string {
  const parts: string[] = [];
  if (ctx.map) {
    parts.push(
      `[proje] bu workspace'teki dosyalar (${ctx.fileCount} dosya${ctx.mapTruncated ? ', liste kırpıldı' : ''}):\n${ctx.map}`,
    );
  }
  for (const f of ctx.keyFiles) {
    parts.push(`[proje:${f.path}]\n${f.content}`);
  }
  if (ctx.memory.trim()) {
    parts.push(`[notlar]\n${ctx.memory.trim()}`);
  }
  return parts.join('\n');
}

// ── Önbellek ──────────────────────────────────────────────────────────
interface CacheEntry {
  sig: string;
  value: RepoContext;
  /** Önbelleğin son doğrulandığı an (stale-while-revalidate yaşı). */
  checkedAt: number;
}

/**
 * Faz 7 (P0-A) — önbellek **taze önce, sonra doğrula** (stale-while-revalidate).
 *
 * Önceden her turda `list_tree` IPC'si beklenir, imza karşılaştırılır ve ancak
 * sonra önbellekten dönülürdü → istek öncesi seri bir gidiş-dönüş. Artık yaşı
 * `REPO_CONTEXT_STALE_MS` altındaki kayıt **hemen** döner; tazeleme arka planda
 * tek seferde (uçuşta bir tane) koşar. Bayat kayıt yoksa eski davranış: bekle.
 */
const cache = new Map<string, CacheEntry>();
/** Aynı anahtar için eşzamanlı tazeleme olmasın. */
const inflight = new Map<string, Promise<RepoContext>>();

/** Bu yaşın altındaki önbellek beklemeden döner (arka planda tazelenir). */
export const REPO_CONTEXT_STALE_MS = 30_000;

function cacheKey(root: string, maxChars: number): string {
  // Harita bütçesi (modele göre ölçeklenir) farklı bir metin üretir → anahtarın
  // parçası. Önceden yalnız kök anahtardı: model değişince eski modelin
  // kırpılmış haritası dönüyordu.
  return `${root}\u0000${maxChars}`;
}

function signature(entries: TreeEntry[]): string {
  // Dosya listesi + boyut + mtime imzası: düzenlenen dosya ilk/son sırada
  // olmasa bile önbellek tazelenir (eski imza yalnızca sayı + uçları görürdü).
  const first = entries[0]?.path ?? '';
  const last = entries[entries.length - 1]?.path ?? '';
  let acc = 0;
  for (const e of entries) {
    acc = (Math.imul(acc, 31) + ((e.size | 0) ^ (e.mtime ?? 0))) >>> 0;
  }
  return `${entries.length}:${first}:${last}:${acc.toString(16)}`;
}

/**
 * Repo bağlamını hazırlar (önbellekli).
 * `maxChars` verilmezse modelin context penceresine göre ölçeklenir
 * (pencere × %2, tavan 8k karakter).
 */
export async function buildRepoContext(
  root: string,
  opts: {
    model?: string;
    customModels?: import('../../types').CustomModel[];
    maxChars?: number;
  } = {},
): Promise<RepoContext> {
  const empty: RepoContext = {
    root,
    text: '',
    fileCount: 0,
    keyFiles: [],
    memory: '',
    error: null,
  };
  if (!root) return empty;
  // Tauri dışında (tarayıcı-dev) Rust komutları yok → bağlam hazırlanamaz;
  // bu bir hata değil, sessizce boş geçilir (agent zaten Tauri gerektirir).
  const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
  if (!isTauri) return empty;

  // Harita boyutu: modelin context penceresine göre ölçekli.
  // (Not: `window` global'ı gölgelenmesin diye `ctxWindow` adı kullanıldı.)
  const ctxWindow = opts.model ? windowFor(opts.model, opts.customModels ?? []) : 200_000;
  const maxChars = opts.maxChars ?? Math.min(8000, Math.floor(ctxWindow * 0.02));
  const key = cacheKey(root, maxChars);

  // Faz 7 (P0-A): taze kayıt varsa IPC'yi hiç beklemeden dön. Bayat kayıtta
  // eskisini hemen ver, tazelemeyi arka planda (uçuşta tek) başlat. Kayıt
  // yoksa eski davranış: bekle.
  const cached = cache.get(key);
  if (cached) {
    if (Date.now() - cached.checkedAt < REPO_CONTEXT_STALE_MS) return cached.value;
    // Arka plan tazelemesi: hata akışı bozmasın (eski değer zaten döndü).
    void refreshRepoContext(key, root, maxChars).catch(() => undefined);
    return cached.value;
  }
  return refreshRepoContext(key, root, maxChars);
}

/**
 * Önbelleği doğrulayıp gerekirse yeniden kurar. Aynı anahtar için eşzamanlı
 * çağrılar tek uçuşa düşer (sunucu gecikmesinde üst üste `list_tree` atılmaz).
 */
function refreshRepoContext(key: string, root: string, maxChars: number): Promise<RepoContext> {
  const running = inflight.get(key);
  if (running) return running;
  const p = computeRepoContext(key, root, maxChars).finally(() => {
    if (inflight.get(key) === p) inflight.delete(key);
  });
  inflight.set(key, p);
  return p;
}

async function computeRepoContext(
  key: string,
  root: string,
  maxChars: number,
): Promise<RepoContext> {
  const empty: RepoContext = {
    root,
    text: '',
    fileCount: 0,
    keyFiles: [],
    memory: '',
    error: null,
  };
  let tree: TreeEntry[] = [];
  try {
    tree = await listTree(root, 400);
  } catch (e) {
    empty.error = e instanceof Error ? e.message : String(e);
    return empty;
  }
  const paths = tree.map((e) => e.path);
  const sig = signature(tree);
  const cached = cache.get(key);
  if (cached && cached.sig === sig) {
    // İçerik aynı: yalnız doğrulama zamanı tazelenir (yeniden kurulum yok).
    cached.checkedAt = Date.now();
    return cached.value;
  }

  // Faz C — dosya başı özetleri: haritadaki dosyaların **ne içerdiğini** tek
  // satırda gösterir. Model yanlış dosyayı okumadan önce konumlanır.
  // Maliyet: aday başına ~60 satır, TEK batch IPC'si. Anahtar dosyalar zaten
  // okunacağı için özet adayı yapılmaz (çift okuma olmaz).
  const wantedKey = KEY_FILES.filter((name) => paths.includes(name));
  const headCandidates = selectHeadCandidates(
    prioritizeFiles(paths.filter((p) => !wantedKey.includes(p as (typeof KEY_FILES)[number]))),
  );

  // Tek IPC: anahtar dosyalar + baş özetleri birlikte okunur (Faz 1 deseni).
  const requests: BatchReadRequest[] = [
    ...wantedKey.map((name) => ({ path: name, limit: name === 'README.md' ? 80 : 150 })),
    ...headCandidates.map((path) => ({ path, limit: headReadLimit() })),
  ];
  const batchPromise: Promise<BatchReadResult[]> =
    requests.length === 0 ? Promise.resolve([]) : readFilesBatch(root, requests).catch(() => []);
  const [memoryRaw, batch] = await Promise.all([readMemory(root), batchPromise]);

  const keyFiles: Array<{ path: string; content: string }> = [];
  const rawHeads: Array<{ path: string; summary: string }> = [];
  for (const r of batch) {
    if (r.error || !r.page) continue;
    const content = r.page.content;
    if (!content.trim()) continue;
    if (wantedKey.includes(r.path as (typeof KEY_FILES)[number])) {
      keyFiles.push({ path: r.path, content: content.slice(0, KEY_FILE_MAX_CHARS) });
      continue;
    }
    const summary = extractHeadSummary(r.path, content);
    if (summary) rawHeads.push({ path: r.path, summary });
  }
  const budget = budgetHeads(rawHeads, headsBudgetFor(maxChars));
  const map = buildMapText(paths, maxChars, budget.heads);
  if (rawHeads.length > 0) {
    logInfo('repoContext.heads', {
      candidates: headCandidates.length,
      summarized: budget.heads.size,
      skipped: budget.skipped,
      chars: budget.usedChars,
    });
  }

  // Kalıcı notlar: yalnızca **son** kayıtlar (eski notlar bağlamdan düşer).
  const memory =
    memoryRaw.length > MEMORY_MAX_CHARS ? memoryRaw.slice(-MEMORY_MAX_CHARS) : memoryRaw;
  const text = composeProjectBlock({
    map: map.text,
    mapTruncated: map.truncated,
    fileCount: map.fileCount,
    keyFiles,
    memory,
  });

  const value: RepoContext = {
    root,
    text,
    fileCount: map.fileCount,
    keyFiles: keyFiles.map((f) => f.path),
    memory,
    heads: budget.heads.size,
    error: null,
  };
  cache.set(key, { sig, value, checkedAt: Date.now() });
  return value;
}

/** Önbelleği temizle (workspace değişti / test). */
export function clearRepoContextCache(): void {
  cache.clear();
  inflight.clear();
}

/** Kalıcı hafızaya not ekle (Rust `memory_append`). */
export async function appendMemory(root: string, text: string): Promise<string> {
  return invokeRust<string>('memory_append', { root, text });
}

export { MEMORY_FILE };
