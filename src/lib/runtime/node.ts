/**
 * NodeRuntime — masaüstü/Tauri olmadan araçları çalıştıran runtime adaptörü.
 *
 * Headless CLI bu adaptörü kullanır. Güvenlik kuralları Rust `fs.rs` jail'i ile
 * aynıdır: tüm yollar workspace köküne hapsedilir, symlink kaçışı realpath ile
 * engellenir, bloklu dizin/dosya/uzantılar reddedilir, `exec` shell yorumu
 * olmadan `spawn(cmd, args)` ile çalışır.
 *
 * Yalnızca headless CLI paketinde kullanılır (tarayıcı bundle'ına girmez).
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promises as fsp } from 'node:fs';
import { constants as fsConstants } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  isBlockedDir,
  isBlockedExt,
  isBlockedFile,
  isExecAllowed,
  isFileArgSafe,
  isReadOnlyExec,
} from '../engine/policy';
import toolOutputPolicy from '../engine/toolOutputPolicy.json';
import { secureRandomId } from '../randomId';
import type {
  DirEntry,
  ExecOut,
  ExecRequest,
  ExecStream,
  GlobOptions,
  GrepHit,
  GrepOptions,
  ReadFileOptions,
  ReadFileResult,
  ToolRuntime,
  WriteFileResult,
} from './types';

/** Rust `fs.rs` sabitleriyle aynı sayfa sınırları. */
const MAX_READ_BYTES = 64 * 1024;
const MAX_READ_LINES = 2000;
const MAX_READ_FILE_BYTES = 1024 * 1024;
const MAX_GREP_HITS = 100;
const MAX_GREP_HIT_LIMIT = 2000;
const MAX_GLOB_HITS = 100;
const MAX_WRITE_BYTES = 512 * 1024;
const MAX_PATCH_BYTES = 1024 * 1024;

const TOOL_OUTPUT_DIR = '.macrocode/tool-outputs';
const TOOL_OUTPUT_TMP_DIR = 'macrocode-artifacts';
const TOOL_OUTPUT_NAME_RE = /^tool-output-[a-zA-Z0-9_-]+\.log$/;
const TOOL_OUTPUT_PREFIX = 'tool-output-';

interface Policy {
  softMaxChars: number;
  headChars: number;
  tailChars: number;
  hardMaxBytes: number;
  hardMaxLines: number;
  summaryMaxChars: number;
}

const OUTPUT_POLICY = toolOutputPolicy as Policy;

export interface NodeRuntimeOptions {
  /** Artifact kökü (varsayılan: os.tmpdir()/macrocode-artifacts). */
  artifactDir?: string;
}

function err(msg: string): Error {
  return new Error(msg);
}

function toPosix(p: string): string {
  return p.replace(/\\/g, '/');
}

/** Yönetilen tool-output artifact yolu mu? (yalnızca okuma istisnası) */
function isManagedArtifactPath(relOrAbs: string): boolean {
  const normalized = toPosix(relOrAbs.trim());
  if (!normalized.startsWith(`${TOOL_OUTPUT_DIR}/`)) {
    if (!path.isAbsolute(normalized)) return false;
    const parts = normalized.split('/');
    let idx = -1;
    for (let i = parts.length - 1; i >= 0; i--) {
      if (parts[i] === TOOL_OUTPUT_TMP_DIR) {
        idx = i;
        break;
      }
    }
    if (idx < 1 || idx + 3 !== parts.length) return false;
    const name = parts[idx + 2];
    return TOOL_OUTPUT_NAME_RE.test(name) && name.length > TOOL_OUTPUT_PREFIX.length;
  }
  const name = normalized.slice(TOOL_OUTPUT_DIR.length + 1);
  return (
    TOOL_OUTPUT_NAME_RE.test(name) &&
    name.slice(0, -'.log'.length).length > TOOL_OUTPUT_PREFIX.length
  );
}

/**
 * Yönetilen artifact *biçimi* mi? (artifactRoot'a göre yapısal; özel
 * `artifactDir` verildiğinde de çalışır). Yalnız ad + şekil denetlenir;
 * kök/workspace doğrulaması `resolveArtifactPath` içindedir.
 */
function isArtifactShape(relOrAbs: string): boolean {
  const normalized = toPosix(relOrAbs.trim());
  if (!path.isAbsolute(normalized)) {
    if (!normalized.startsWith(`${TOOL_OUTPUT_DIR}/`)) return false;
    const name = normalized.slice(TOOL_OUTPUT_DIR.length + 1);
    return (
      TOOL_OUTPUT_NAME_RE.test(name) &&
      name.slice(0, -'.log'.length).length > TOOL_OUTPUT_PREFIX.length
    );
  }
  const name = path.basename(normalized);
  return (
    TOOL_OUTPUT_NAME_RE.test(name) &&
    name.slice(0, -'.log'.length).length > TOOL_OUTPUT_PREFIX.length
  );
}

function workspaceKey(root: string): string {
  const base = path.basename(root.trim()) || 'workspace';
  const safe = base.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 24) || 'workspace';
  const hash = createHash('sha256').update(root).digest('hex').slice(0, 12);
  return `${safe}-${hash}`;
}

function toolOutputName(): string {
  return `tool-output-${secureRandomId()}.log`;
}

function charCount(text: string): number {
  let n = 0;
  for (const _ of text) n++;
  return n;
}

function takeChars(text: string, max: number): string {
  if (max <= 0) return '';
  let out = '';
  let n = 0;
  for (const ch of text) {
    if (n >= max) break;
    out += ch;
    n++;
  }
  return out;
}

function takeLastChars(text: string, max: number): string {
  if (max <= 0) return '';
  const chars = [...text];
  if (chars.length <= max) return text;
  return chars.slice(chars.length - max).join('');
}

function oneLine(text: string, max: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  if (max <= 0) return '';
  return charCount(flat) <= max ? flat : `${takeChars(flat, max - 1)}…`;
}

function byteLength(text: string): number {
  return Buffer.byteLength(text, 'utf8');
}

function lineCount(text: string): number {
  if (text.length === 0) return 0;
  let n = 0;
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) n++;
  return text.endsWith('\n') ? n : n + 1;
}

/** Glob desenini regex'e çevirir (`*`, `**`, `?` destekli). */
function globToRegExp(pattern: string): RegExp {
  const pat = toPosix(pattern.trim());
  let re = '';
  for (let i = 0; i < pat.length; i++) {
    const ch = pat[i];
    if (ch === '*') {
      if (pat[i + 1] === '*') {
        // `**/` → sıfır veya daha çok dizin; `**` → her şey
        if (pat[i + 2] === '/') {
          re += '(?:.*/)?';
          i += 2;
        } else {
          re += '.*';
          i += 1;
        }
      } else {
        re += '[^/]*';
      }
    } else if (ch === '?') {
      re += '[^/]';
    } else if ('\\^$.|+()[]{}'.includes(ch)) {
      re += `\\${ch}`;
    } else {
      re += ch;
    }
  }
  try {
    return new RegExp(`^${re}$`);
  } catch {
    throw err('geçersiz glob deseni');
  }
}

interface IgnoreRule {
  pattern: string;
  dirOnly: boolean;
  negated: boolean;
  anchored: boolean;
}

async function readIgnoreRules(root: string): Promise<IgnoreRule[]> {
  const rules: IgnoreRule[] = [];
  for (const name of ['.gitignore', '.ignore']) {
    let text = '';
    try {
      text = await fsp.readFile(path.join(root, name), 'utf8');
    } catch {
      continue;
    }
    for (const raw of text.split(/\r?\n/)) {
      let line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const negated = line.startsWith('!');
      if (negated) line = line.slice(1);
      const dirOnly = line.endsWith('/');
      if (dirOnly) line = line.slice(0, -1);
      if (!line) continue;
      rules.push({
        pattern: line,
        dirOnly,
        negated,
        anchored: line.includes('/') || line.startsWith('**'),
      });
    }
  }
  return rules;
}

function isIgnored(rel: string, isDir: boolean, rules: IgnoreRule[]): boolean {
  let ignored = false;
  const segments = rel.split('/');
  for (const rule of rules) {
    if (rule.dirOnly && !isDir) {
      // Dizin kuralı (`ignored/`) yalnızca o dizini ve altını etkiler.
      const baseName = rule.pattern.replace(/^\*\*\//, '').replace(/^\/+/, '');
      const hit =
        segments.includes(baseName) ||
        segments.some((s) => s === baseName) ||
        (rule.anchored && rel.startsWith(`${baseName}/`));
      if (hit) ignored = !rule.negated;
      continue;
    }
    const pat = rule.pattern.replace(/^\*\*\//, '').replace(/^\/+/, '');
    const re = globToRegExp(rule.anchored ? pat : `**/${pat}`);
    const baseName = segments[segments.length - 1];
    const hit = re.test(rel) || (!rule.anchored && re.test(baseName)) || rel === pat;
    if (hit) ignored = !rule.negated;
  }
  return ignored;
}

/** Kök ve workspace-relative yolu jail içinde çözer (Rust `resolve_rooted`). */
async function resolveRooted(root: string, rel: string): Promise<string> {
  const trimmed = rel.trim().replace(/\\/g, '/');
  const base = await fsp.realpath(root).catch(() => {
    throw err(`workspace kökü geçersiz: ${root}`);
  });
  if (trimmed === '' || trimmed === '.') return base;
  if (path.isAbsolute(trimmed)) {
    throw err('mutlak yol yasak · workspace-relative yol kullan');
  }
  if (trimmed.split('/').some((s) => s === '..')) {
    throw err('root dışına çıkılamaz (../ yasak)');
  }
  for (const seg of trimmed.split('/').filter(Boolean)) {
    if (isBlockedDir(seg)) throw err(`yasaklı dizin: ${seg}`);
    if (!isManagedArtifactPath(trimmed)) {
      if (isBlockedFile(seg)) throw err(`yasaklı dosya: ${seg}`);
      if (seg.toLowerCase().startsWith('.env.')) throw err(`yasaklı dosya: ${seg}`);
      if (isBlockedExt(seg)) throw err(`yasaklı dosya: ${seg}`);
    }
  }
  const joined = path.join(base, ...trimmed.split('/'));
  // Mevcut hedef: symlink'i çöz ve jail'i yeniden doğrula.
  const existing = await fsp.realpath(joined).catch(() => null);
  if (existing) {
    if (!isInside(base, existing)) throw err('root dışına çıkılamaz');
    return existing;
  }
  // Henüz var olmayan dosya: en yakın var olan ebeveyni doğrula.
  let parent = path.dirname(joined);
  for (;;) {
    const real = await fsp.realpath(parent).catch(() => null);
    if (real) {
      if (!isInside(base, real)) throw err('root dışına çıkılamaz');
      break;
    }
    const next = path.dirname(parent);
    if (next === parent) throw err('dizin okunamadı: hedef yok');
    parent = next;
  }
  return joined;
}

function isInside(base: string, target: string): boolean {
  return target === base || target.startsWith(`${base}${path.sep}`);
}

/**
 * Yönetilen tool-output artifact'ını çözer (Rust `read_tool_output_page` paritesi).
 *
 * Biçim artifact değilse `null` döner (normal `resolveRooted` yoluna gider).
 * Artifact biçimindeyse ama bulunamaz / bu workspace'e ait değilse / jail
 * dışındaysa net hata fırlatır. `..` içeren yollar reddedilir.
 */
async function resolveArtifactPath(
  artifactRoot: string,
  root: string,
  relOrAbs: string,
): Promise<string | null> {
  const trimmed = relOrAbs.trim().replace(/\\/g, '/');
  if (trimmed.split('/').some((s) => s === '..')) {
    if (isArtifactShape(trimmed)) throw err('artifact yolunda ../ yasak');
    return null;
  }
  if (!isArtifactShape(trimmed)) return null;
  const realArtifactRoot = await fsp.realpath(artifactRoot).catch(() => path.resolve(artifactRoot));
  const key = workspaceKey(root);

  if (path.isAbsolute(trimmed)) {
    // Mutlak yol: yalnız `artifactRoot/<bu workspace anahtarı>/tool-output-*.log`.
    const gotKey = path.basename(path.dirname(trimmed));
    const name = path.basename(trimmed);
    if (gotKey !== key) throw err("artifact bu workspace'e ait değil");
    const candidate = path.join(realArtifactRoot, gotKey, name);
    const real = await fsp.realpath(candidate).catch(() => null);
    if (!real) throw err('artifact bulunamadı');
    if (!isInside(realArtifactRoot, real)) throw err('artifact jail dışı');
    const st = await fsp.stat(real).catch(() => null);
    if (!st?.isFile()) throw err('artifact bulunamadı');
    return real;
  }

  // Legacy göreli biçim `.macrocode/tool-outputs/<ad>`:
  // önce yeni yer (artifactRoot/<key>/), sonra migration öncesi workspace içi.
  const name = trimmed.slice(TOOL_OUTPUT_DIR.length + 1);
  const legacyBase = path.join(
    await fsp.realpath(root).catch(() => path.resolve(root)),
    TOOL_OUTPUT_DIR,
  );
  // Jail tabanı tam olarak artifact dizinidir: `.macrocode` altındaki başka
  // bir konumdan `tool-output-*.log` okunamaz (yalnız `.macrocode/tool-outputs/`).
  const candidates: Array<{ dir: string; base: string }> = [
    { dir: path.join(realArtifactRoot, key), base: realArtifactRoot },
    { dir: legacyBase, base: legacyBase },
  ];
  for (const cand of candidates) {
    const real = await fsp.realpath(path.join(cand.dir, name)).catch(() => null);
    if (!real) continue;
    if (!isInside(cand.base, real)) throw err('artifact jail dışı');
    const st = await fsp.stat(real).catch(() => null);
    if (!st?.isFile()) continue;
    return real;
  }
  throw err('artifact bulunamadı');
}

/** Artifact okuması için üst sınır (1 MB tool-output dosya sınırından bağımsız). */
const MAX_ARTIFACT_READ_BYTES = 64 * 1024 * 1024;

/** Artifact'ın tamamını UTF-8 metin projeksiyonuna çevirip sayfalar. */
async function readArtifactPage(full: string, o: ReadFileOptions): Promise<ReadFileResult> {
  const stat = await fsp.stat(full).catch(() => {
    throw err('artifact bulunamadı');
  });
  if (!stat.isFile()) throw err('artifact bulunamadı');
  if (stat.size > MAX_ARTIFACT_READ_BYTES) throw err('artifact çok büyük (64MB+)');
  const buf = await fsp.readFile(full);
  const limit = Math.min(MAX_READ_LINES, Math.max(1, Math.floor(o.limit ?? MAX_READ_LINES)));
  const page = readPage(buf, limit, o.offset ?? null, o.column ?? null);
  return { ...page, artifact: true };
}

/**
 * Sayfalı okuyucu: Rust `read_file` davranışının karşılığı.
 *
 * - CRLF satır sonları `\r\n` → `\n` gibi normalize edilir (içerikte `\r` kalmaz).
 * - `column` 1-tabanlı Unicode karakter (code point) konumudur.
 * - Sayfa tüm dosyayı kapsıyorsa ve dosya trailing newline ile bitiyorsa korunur.
 * - Bayt bütçesi 64 KiB'dir; uzun satırlar `next_column` ile devam eder.
 */
function readPage(
  buffer: Buffer,
  limit: number,
  offset: number | null,
  column: number | null,
  preserveTrailingNewline = false,
): ReadFileResult {
  const text = buffer.toString('utf8');
  const endsWithNewline = text.endsWith('\n');
  const rawLines = text.split('\n');
  if (endsWithNewline) rawLines.pop();
  for (let i = 0; i < rawLines.length; i++) {
    if (rawLines[i].endsWith('\r')) rawLines[i] = rawLines[i].slice(0, -1);
  }
  const totalLines = rawLines.length;

  const startLine = Math.max(1, offset ?? 1);
  const startCol = Math.max(1, column ?? 1);
  if (startLine > totalLines) {
    return {
      content: '',
      truncated: false,
      next_offset: null,
      next_column: null,
      total_lines: totalLines,
      artifact: false,
    };
  }

  const outLines: string[] = [];
  let usedBytes = 0;
  let truncated = false;
  let nextOffset: number | null = null;
  let nextColumn: number | null = null;

  for (let i = startLine - 1; i < totalLines; i++) {
    const originalLine = rawLines[i];
    const chars = [...originalLine];
    const startIndex = i === startLine - 1 && startCol > 1 ? startCol - 1 : 0;
    const line = startIndex > 0 ? chars.slice(startIndex).join('') : originalLine;
    if (outLines.length >= limit) {
      truncated = true;
      nextOffset = i + 1;
      nextColumn = 1;
      break;
    }
    const sep = outLines.length > 0 ? 1 : 0;
    const lineBytes = byteLength(line);
    if (usedBytes + sep + lineBytes > MAX_READ_BYTES) {
      // Uzun satır: bayt bütçesine sığan kısmı al, next_column üret.
      let fit = '';
      let fitBytes = 0;
      let consumed = 0;
      for (const ch of line) {
        const w = byteLength(ch);
        if (usedBytes + sep + fitBytes + w > MAX_READ_BYTES) break;
        fit += ch;
        fitBytes += w;
        consumed += 1;
      }
      if (fit.length === 0 && outLines.length > 0) {
        // Hiç sığmadı: sonraki sayfada bu satır baştan okunur.
        truncated = true;
        nextOffset = i + 1;
        nextColumn = i === startLine - 1 && startCol > 1 ? startCol : 1;
        break;
      }
      outLines.push(fit);
      usedBytes += sep + fitBytes;
      truncated = true;
      nextOffset = i + 1;
      nextColumn = startIndex + consumed + 1;
      break;
    }
    outLines.push(line);
    usedBytes += sep + lineBytes;
  }

  let content = outLines.join('\n');
  if (
    preserveTrailingNewline &&
    endsWithNewline &&
    startLine === 1 &&
    startCol === 1 &&
    !truncated &&
    outLines.length === totalLines &&
    content.length > 0
  ) {
    content += '\n';
  }

  return {
    content,
    truncated,
    next_offset: nextOffset,
    next_column: nextColumn,
    total_lines: totalLines,
    artifact: false,
  };
}

function applyOutputPolicy(
  raw: string,
  artifact: { path: string; bytes: number; lines: number; summary: string } | null,
  artifactError?: string,
): { text: string; hard: boolean } {
  const chars = charCount(raw);
  const bytes = byteLength(raw);
  const lines = lineCount(raw);
  const hard = bytes > OUTPUT_POLICY.hardMaxBytes || lines >= OUTPUT_POLICY.hardMaxLines;
  if (!hard && chars <= OUTPUT_POLICY.softMaxChars) {
    return { text: raw, hard: false };
  }
  if (!artifact) {
    const reason = oneLine(artifactError ?? 'artifact yazılamadı', 300);
    if (hard) {
      return {
        text: [
          '[tool output redirected to file could not be created; content omitted]',
          `bytes=${bytes}`,
          `lines=${lines}`,
          'summary=Output exceeded hard limit; artifact could not be written.',
          `artifact_error=${reason}`,
        ].join('\n'),
        hard: true,
      };
    }
    const head = takeChars(raw, OUTPUT_POLICY.headChars);
    const tail = takeLastChars(raw, OUTPUT_POLICY.tailChars);
    const omitted = Math.max(0, chars - charCount(head) - charCount(tail));
    return {
      text: [
        '[tool output truncated; middle omitted; full-output file could not be stored]',
        head,
        `[... ${omitted} characters omitted ...]`,
        tail,
        `artifact_error=${reason}`,
      ].join('\n'),
      hard: false,
    };
  }
  if (hard) {
    return {
      text: [
        '[tool output redirected to file; content omitted]',
        `path=${artifact.path}`,
        `bytes=${artifact.bytes}`,
        `lines=${artifact.lines}`,
        `summary=${oneLine(artifact.summary || 'Output is empty.', OUTPUT_POLICY.summaryMaxChars)}`,
        `read_more=read_file(path="${artifact.path}", offset=1, limit=200)`,
      ].join('\n'),
      hard: true,
    };
  }
  const head = takeChars(raw, OUTPUT_POLICY.headChars);
  const tail = takeLastChars(raw, OUTPUT_POLICY.tailChars);
  const omitted = Math.max(0, chars - charCount(head) - charCount(tail));
  return {
    text: [
      '[tool output truncated; middle omitted]',
      head,
      `[... ${omitted} characters omitted; full output at ${artifact.path} (${artifact.bytes} bytes, ${artifact.lines} lines) ...]`,
      tail,
      `read_more=read_file(path="${artifact.path}", offset=1, limit=200)`,
    ].join('\n'),
    hard: false,
  };
}

/** POSIX: süreç grubunu, Windows: ağacı sonlandırır. */
function killTree(child: ChildProcess): void {
  if (child.pid === undefined) return;
  if (process.platform === 'win32') {
    try {
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    } catch {
      // yoksay
    }
    return;
  }
  try {
    process.kill(-child.pid, 'SIGKILL');
  } catch {
    try {
      child.kill('SIGKILL');
    } catch {
      // zaten ölmüş
    }
  }
}

export function createNodeRuntime(opts: NodeRuntimeOptions = {}): ToolRuntime {
  const runningExec = new Map<string, ChildProcess>();
  const artifactRoot = opts.artifactDir ?? path.join(os.tmpdir(), TOOL_OUTPUT_TMP_DIR);

  async function storeToolOutput(
    root: string,
    content: string,
  ): Promise<{ id: string; path: string; bytes: number; lines: number; summary: string }> {
    const key = workspaceKey(root);
    const dir = path.join(artifactRoot, key);
    await fsp.mkdir(dir, { recursive: true });
    const name = toolOutputName();
    const full = path.join(dir, name);
    await fsp.writeFile(full, content, { encoding: 'utf8', mode: 0o600 });
    return {
      id: name.slice(0, -'.log'.length),
      path: toPosix(full),
      bytes: byteLength(content),
      lines: lineCount(content),
      summary: oneLine(content, OUTPUT_POLICY.summaryMaxChars) || 'Output is empty.',
    };
  }

  async function walkFiles(root: string, startDir: string, rules: IgnoreRule[]): Promise<string[]> {
    const base = await fsp.realpath(root);
    const files: string[] = [];
    const stack: Array<{ dir: string; rel: string }> = [
      { dir: startDir, rel: toPosix(path.relative(base, startDir)) },
    ];
    while (stack.length > 0) {
      const cur = stack.pop();
      if (!cur) break;
      let entries;
      try {
        entries = await fsp.readdir(cur.dir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        const rel = cur.rel ? `${cur.rel}/${entry.name}` : entry.name;
        const full = path.join(cur.dir, entry.name);
        // Symlink: canonical hedef jail dışındaysa atla.
        let isDir = entry.isDirectory();
        let isFile = entry.isFile();
        if (entry.isSymbolicLink()) {
          const real = await fsp.realpath(full).catch(() => null);
          if (!real || !isInside(base, real)) continue;
          isDir = (await fsp.stat(real).catch(() => null))?.isDirectory() ?? false;
          isFile = !isDir;
        }
        if (isDir) {
          if (isBlockedDir(entry.name)) continue;
          if (entry.name === '.DS_Store') continue;
          if (isIgnored(rel, true, rules)) continue;
          stack.push({ dir: full, rel });
          continue;
        }
        if (!isFile) continue;
        if (entry.name === '.DS_Store') continue;
        if (isBlockedFile(entry.name)) continue;
        if (entry.name.toLowerCase().startsWith('.env.')) continue;
        if (isBlockedExt(entry.name)) continue;
        if (isIgnored(rel, false, rules)) continue;
        if (rel.split('/').some((s) => isBlockedDir(s))) continue;
        files.push(rel);
      }
    }
    files.sort();
    return files;
  }

  return {
    kind: 'node',

    async listDir(root, rel) {
      const dir = await resolveRooted(root, rel);
      const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => {
        throw err('dizin okunamadı');
      });
      const out: DirEntry[] = [];
      for (const e of entries) {
        if (e.name === '.DS_Store') continue;
        let isDir = e.isDirectory();
        if (e.isSymbolicLink()) {
          const st = await fsp.stat(path.join(dir, e.name)).catch(() => null);
          isDir = st?.isDirectory() ?? false;
        }
        if (isDir && isBlockedDir(e.name)) continue;
        out.push({ name: e.name, is_dir: isDir });
      }
      out.sort((a, b) =>
        a.is_dir !== b.is_dir ? (a.is_dir ? -1 : 1) : a.name.localeCompare(b.name),
      );
      return out;
    },

    async readFile(root, rel, o: ReadFileOptions = {}) {
      // Yönetilen artifact yolu: `resolveRooted` jail'ine girmeden özel çözümleyici.
      const artifact = await resolveArtifactPath(artifactRoot, root, rel);
      if (artifact) return readArtifactPage(artifact, o);
      const full = await resolveRooted(root, rel);
      const stat = await fsp.stat(full).catch(() => {
        throw err('dosya bulunamadı');
      });
      if (stat.isDirectory()) throw err('dizin okunamaz · list_dir kullan');
      const limit = Math.min(MAX_READ_LINES, Math.max(1, Math.floor(o.limit ?? MAX_READ_LINES)));
      // Rust `read_file` ile aynı sınır: 1MB üstü ve binary dosyalar reddedilir.
      if (stat.size > MAX_READ_FILE_BYTES) throw err('dosya çok büyük (1MB+)');
      const buf = await fsp.readFile(full);
      if (buf.subarray(0, Math.min(buf.length, 8192)).includes(0)) {
        throw err('binary dosya okunamaz');
      }
      return readPage(buf, limit, o.offset ?? null, o.column ?? null, true);
    },

    async readFileFull(root, rel) {
      const artifact = await resolveArtifactPath(artifactRoot, root, rel);
      if (artifact) {
        const st = await fsp.stat(artifact).catch(() => null);
        if (!st?.isFile()) throw err('artifact bulunamadı');
        if (st.size > MAX_ARTIFACT_READ_BYTES) throw err('artifact çok büyük (64MB+)');
        return (await fsp.readFile(artifact)).toString('utf8');
      }
      const full = await resolveRooted(root, rel);
      const stat = await fsp.stat(full).catch(() => {
        throw err('dosya bulunamadı');
      });
      if (stat.isDirectory()) throw err('dizin okunamaz · list_dir kullan');
      if (stat.size > MAX_READ_FILE_BYTES) throw err('dosya çok büyük (1MB+)');
      const buf = await fsp.readFile(full);
      if (buf.subarray(0, Math.min(buf.length, 8192)).includes(0)) {
        throw err('binary dosya okunamaz');
      }
      return buf.toString('utf8');
    },

    async writeFile(root, rel, content): Promise<WriteFileResult> {
      if (byteLength(content) > MAX_WRITE_BYTES) throw err('içerik çok büyük (512KB+)');
      const full = await resolveRooted(root, rel);
      const stat = await fsp.stat(full).catch(() => null);
      if (stat?.isDirectory()) throw err('dizin üzerine yazılamaz');
      try {
        const handle = await fsp.open(
          full,
          fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL,
          0o644,
        );
        try {
          await handle.writeFile(content, 'utf8');
        } finally {
          await handle.close();
        }
        return { created: true };
      } catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        if (code === 'EEXIST') {
          throw err(`dosya zaten var: ${rel.trim().replace(/\\/g, '/')} · edit_file kullan`);
        }
        throw err(`yazılamadı: ${e instanceof Error ? e.message : String(e)}`);
      }
    },

    async applyPatch(root, rel, content) {
      if (byteLength(content) > MAX_PATCH_BYTES) throw err('yeni içerik çok büyük (1MB+)');
      const base = await fsp.realpath(root);
      const full = await resolveRooted(root, rel);
      const existing = await fsp.stat(full).catch(() => null);
      if (existing?.isDirectory()) throw err('hedef bir dizin · üzerine yazılamaz');
      if (existing) {
        const linkStat = await fsp.lstat(full);
        if (linkStat.isSymbolicLink()) throw err('hedef symlink · üzerine yazma reddedildi');
        // Basit yedek: .macrocode/backups/<zaman>_<ad>
        try {
          const backupDir = path.join(base, '.macrocode', 'backups');
          const realBackup = await fsp.realpath(path.dirname(backupDir)).catch(() => base);
          if (!isInside(base, realBackup)) throw err('yedek dizini jail dışı');
          await fsp.mkdir(backupDir, { recursive: true });
          const old = await fsp.readFile(full);
          const name = `${Date.now()}_${path.basename(full).replace(/[^a-zA-Z0-9._-]/g, '_')}`;
          await fsp.writeFile(path.join(backupDir, name), old);
        } catch (e) {
          if (e instanceof Error && e.message.includes('jail dışı')) throw e;
          // Yedek alınamazsa yazma yine denenir (masaüstünde yedek kritik değil).
        }
      }
      await fsp.mkdir(path.dirname(full), { recursive: true });
      // Atomik yazma: aynı dizinde geçici dosya + rename.
      const tmp = path.join(
        path.dirname(full),
        `.${path.basename(full)}.mc-${process.pid}-${secureRandomId()}`,
      );
      await fsp.writeFile(tmp, content, { encoding: 'utf8', mode: 0o644 });
      await fsp.rename(tmp, full);
    },

    async grep(root, pattern, o: GrepOptions = {}) {
      const pat = pattern.trim();
      if (!pat) throw err('arama deseni boş olamaz');
      if (pat.length > 200) throw err('arama deseni çok uzun');
      const startDir = await resolveRooted(root, o.path ?? '');
      const caseSensitive = o.caseSensitive !== false;
      let re: RegExp | null = null;
      if (o.regex) {
        try {
          re = new RegExp(pat, caseSensitive ? '' : 'i');
        } catch (e) {
          throw err(`geçersiz regex: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
      const lowerPat = pat.toLowerCase();
      const includeRe = o.include ? globToRegExp(o.include) : null;
      const limit = Math.min(MAX_GREP_HIT_LIMIT, Math.max(1, Math.floor(o.limit ?? MAX_GREP_HITS)));
      const base = await fsp.realpath(root);
      const rules = await readIgnoreRules(base);
      const files = await walkFiles(root, startDir, rules);
      const hits: GrepHit[] = [];
      for (const rel of files) {
        if (hits.length >= limit) break;
        if (includeRe) {
          const baseName = rel.split('/').pop() ?? rel;
          if (!includeRe.test(rel) && !includeRe.test(baseName)) continue;
        }
        let buf: Buffer;
        try {
          buf = await fsp.readFile(path.join(base, ...rel.split('/')));
        } catch {
          continue;
        }
        if (buf.length === 0) continue;
        if (buf.subarray(0, Math.min(buf.length, 8192)).includes(0)) continue;
        const text = buf.toString('utf8');
        const lines = text.split('\n');
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i].endsWith('\r') ? lines[i].slice(0, -1) : lines[i];
          const hit = re
            ? re.test(line)
            : caseSensitive
              ? line.includes(pat)
              : line.toLowerCase().includes(lowerPat);
          if (!hit) continue;
          hits.push({ path: rel, line: i + 1, text: takeChars(line, 240) });
          if (hits.length >= limit) break;
        }
      }
      hits.sort((a, b) => (a.path === b.path ? a.line - b.line : a.path.localeCompare(b.path)));
      return hits;
    },

    async glob(root, pattern, o: GlobOptions = {}) {
      const pat = toPosix(pattern.trim());
      if (!pat) throw err('glob deseni boş olamaz');
      if (pat.length > 200) throw err('glob deseni çok uzun');
      if (pat.startsWith('/') || pat.split('/').some((s) => s === '..')) {
        throw err('root dışına çıkılamaz · workspace-relative desen kullan');
      }
      const startDir = await resolveRooted(root, o.path ?? '');
      const stat = await fsp.stat(startDir).catch(() => null);
      if (!stat?.isDirectory()) throw err('dizin değil · desen alt dizinde aranır');
      const base = await fsp.realpath(root);
      const rules = await readIgnoreRules(base);
      const files = await walkFiles(root, startDir, rules);
      const startRel = toPosix(path.relative(base, startDir));
      const re = globToRegExp(pat);
      const out: DirEntry[] = [];
      for (const rel of files) {
        if (out.length >= MAX_GLOB_HITS) break;
        const scoped = startRel ? rel.slice(startRel.length + 1) : rel;
        if (!re.test(rel) && !re.test(scoped)) continue;
        out.push({ name: rel, is_dir: false });
      }
      out.sort((a, b) => a.name.localeCompare(b.name));
      return out;
    },

    async exec(
      req: ExecRequest,
      onStream?: (s: ExecStream, data: string) => void,
      signal?: AbortSignal,
    ) {
      if (!req.commandsEnabled) throw err('komut çalıştırma kapalı (komut kademesi: off)');
      const cmd = req.cmd.trim();
      if (!cmd) throw err('komut boş olamaz');
      for (const a of req.args) {
        if (a.includes('\n') || a.includes('\0')) throw err('geçersiz argüman');
      }
      const rootBase = await fsp.realpath(req.root).catch(() => {
        throw err(`workspace kökü geçersiz: ${req.root}`);
      });
      const cwdReal = await fsp.realpath(req.cwd).catch(() => {
        throw err(`cwd geçersiz: ${req.cwd}`);
      });
      if (!isInside(rootBase, cwdReal)) throw err('cwd workspace dışına çıkamaz');
      // TS policy ikinci kapı: allowlist / readOnly / unlisted kuralları.
      if (req.readOnly) {
        if (!isReadOnlyExec(cmd, req.args)) {
          throw err(`salt-okunur araç allowlist dışı komut: ${cmd}`);
        }
      } else if (!req.allowUnlisted && cmd !== 'rm') {
        if (!isExecAllowed(cmd, req.args, req.extraAllow ?? {})) {
          throw err(`komut allowlist dışı (onay gerekli): ${cmd}`);
        }
      }
      if (cmd === 'rm') {
        // rm yalnızca -i; -f/-r reddi policy tarafındadır.
        if (!isExecAllowed(cmd, req.args, {})) {
          throw err('yasaklı komut: rm yalnızca -i ile · -f/-r reddedilir');
        }
      }
      for (const a of req.args) {
        if (!isFileArgSafe(a)) throw err(`argüman jail dışı: ${a}`);
      }

      return new Promise<ExecOut>((resolve, reject) => {
        let child: ChildProcess;
        try {
          child = spawn(cmd, req.args, {
            cwd: cwdReal,
            shell: false,
            stdio: ['ignore', 'pipe', 'pipe'],
            detached: process.platform !== 'win32',
            windowsHide: true,
            env: process.env,
          });
        } catch (e) {
          reject(err(`komut çalıştırılamadı: ${e instanceof Error ? e.message : String(e)}`));
          return;
        }
        if (child.pid !== undefined) runningExec.set(req.runId, child);
        let stdout = '';
        let stderr = '';
        let cancelled = false;
        let timedOut = false;
        let settled = false;
        let timer: ReturnType<typeof setTimeout> | null = null;

        const cleanup = () => {
          if (timer) clearTimeout(timer);
          signal?.removeEventListener('abort', onAbort);
          if (runningExec.get(req.runId) === child) runningExec.delete(req.runId);
        };
        const finish = (code: number) => {
          if (settled) return;
          settled = true;
          cleanup();
          const raw = `[exit ${code}]\n${stdout}${stderr ? `\n[stderr]\n${stderr}` : ''}`;
          const chars = charCount(raw);
          const bytes = byteLength(raw);
          const lines = lineCount(raw);
          const hard = bytes > OUTPUT_POLICY.hardMaxBytes || lines >= OUTPUT_POLICY.hardMaxLines;
          const truncated = hard || chars > OUTPUT_POLICY.softMaxChars;
          if (!truncated) {
            resolve({
              stdout,
              stderr,
              output: raw,
              code,
              truncated: false,
              cancelled,
              timed_out: timedOut,
            });
            return;
          }
          storeToolOutput(req.root, stdout + (stderr ? `\n[stderr]\n${stderr}` : ''))
            .then((artifact) => {
              const shaped = applyOutputPolicy(raw, artifact);
              resolve({
                stdout: '',
                stderr: '',
                output: shaped.text,
                artifact,
                hard: shaped.hard,
                code,
                truncated: true,
                cancelled,
                timed_out: timedOut,
              });
            })
            .catch((e: unknown) => {
              const shaped = applyOutputPolicy(
                raw,
                null,
                e instanceof Error ? e.message : String(e),
              );
              resolve({
                stdout: hard ? '' : stdout,
                stderr: hard ? '' : stderr,
                output: shaped.text,
                hard: shaped.hard,
                code,
                truncated: true,
                cancelled,
                timed_out: timedOut,
              });
            });
        };

        child.stdout?.on('data', (chunk: Buffer) => {
          const text = chunk.toString('utf8');
          stdout += text;
          onStream?.('stdout', text);
        });
        child.stderr?.on('data', (chunk: Buffer) => {
          const text = chunk.toString('utf8');
          stderr += text;
          onStream?.('stderr', text);
        });
        child.on('error', (e) => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(err(`komut çalıştırılamadı: ${e.message}`));
        });
        child.on('close', (code) => {
          finish(typeof code === 'number' ? code : -1);
        });

        timer = Number.isFinite(req.timeoutMs)
          ? setTimeout(
              () => {
                timedOut = true;
                killTree(child);
              },
              Math.max(1, req.timeoutMs),
            )
          : null;
        const onAbort = () => {
          cancelled = true;
          killTree(child);
        };
        if (signal) {
          if (signal.aborted) onAbort();
          else signal.addEventListener('abort', onAbort, { once: true });
        }
      });
    },

    async cancelExec(runId) {
      const child = runningExec.get(runId);
      if (!child) return false;
      killTree(child);
      runningExec.delete(runId);
      return true;
    },

    storeToolOutput,
  };
}
