/**
 * ToolRuntime sözleşmesi — agent araçlarının ihtiyaç duyduğu tüm yan etkili
 * işlemlerin tek arayüzü.
 *
 * Masaüstü uygulaması `createTauriRuntime()` (mevcut `invoke` komutları),
 * headless CLI `createNodeRuntime()` (fs/spawn) kullanır. Agent motoru ve
 * araç modülleri bu arayüz dışında hiçbir platform API'si çağırmaz.
 */

export interface DirEntry {
  name: string;
  is_dir: boolean;
}

export interface ReadFileOptions {
  /** Azami satır sayısı (varsayılan 2000). */
  limit?: number;
  /** 1-tabanlı başlangıç satırı. */
  offset?: number;
  /** Uzun satır devamı için 1-tabanlı Unicode sütunu. */
  column?: number;
}

export interface ReadFileResult {
  content: string;
  truncated: boolean;
  next_offset?: number | null;
  next_column?: number | null;
  total_lines?: number | null;
  /** Yanıtın yönetilen tool-output artifact'ı olduğunu belirtir. */
  artifact?: boolean;
}

export interface WriteFileResult {
  created: boolean;
}

export interface GrepHit {
  path: string;
  line: number;
  text: string;
}

export interface GrepOptions {
  /** Alt dizin (boş = kök). */
  path?: string;
  /** true = düzenli ifade, false = düz metin. */
  regex?: boolean;
  /** Dosya adı glob filtresi (`*.ts`, `src/**\/*.ts`). */
  include?: string;
  caseSensitive?: boolean;
  limit?: number;
}

export interface GlobOptions {
  path?: string;
}

export interface ExecRequest {
  runId: string;
  cmd: string;
  args: string[];
  /** Mutlak çalışma dizini (jail içinde doğrulanır). */
  cwd: string;
  timeoutMs: number;
  root: string;
  extraAllow: Record<string, string[][]>;
  allowUnlisted: boolean;
  /** `exec_readonly` onaysız yolu. */
  readOnly: boolean;
  /** `false` → komut çalıştırma tamamen kapalı (komut kademesi `off`). */
  commandsEnabled: boolean;
}

export interface ExecOut {
  stdout: string;
  stderr: string;
  /** Ortak output policy'den geçirilmiş model payload'ı. */
  output?: string;
  artifact?: {
    path: string;
    bytes: number;
    lines: number;
    summary: string;
  };
  hard?: boolean;
  capture_incomplete?: boolean;
  code: number;
  truncated: boolean;
  cancelled?: boolean;
  timed_out?: boolean;
}

export type ExecStream = 'stdout' | 'stderr';

export interface AuditEntry {
  sessionId: string;
  tool: string;
  argsPreview: string;
  decision: string;
  result: string;
}

/**
 * Araç runtime'ı. Tüm yollar workspace köküne göreceli kabul edilir ve kök
 * dışına çıkış (mutlak yol, `../`, symlink) reddedilir.
 */
export interface ToolRuntime {
  /** Çalışma ortamının adı (teşhis/log için). */
  readonly kind: 'tauri' | 'node';
  listDir(root: string, path: string): Promise<DirEntry[]>;
  readFile(root: string, path: string, opts?: ReadFileOptions): Promise<ReadFileResult>;
  /** Dosyanın tamamını kesintisiz okur (yama tazeliği için). */
  readFileFull(root: string, path: string): Promise<string>;
  /** Yeni dosya oluşturur (create-only, mevcut dosya reddedilir). */
  writeFile(root: string, path: string, content: string): Promise<WriteFileResult>;
  /** Var olan/olmayan dosyayı verilen içerikle değiştirir (yedekli). */
  applyPatch(root: string, path: string, content: string): Promise<void>;
  grep(root: string, pattern: string, opts?: GrepOptions): Promise<GrepHit[]>;
  glob(root: string, pattern: string, opts?: GlobOptions): Promise<DirEntry[]>;
  exec(
    req: ExecRequest,
    onStream?: (stream: ExecStream, data: string) => void,
    signal?: AbortSignal,
  ): Promise<ExecOut>;
  cancelExec(runId: string): Promise<boolean>;
  /** Büyük tool çıktısını artifact dosyasına yazar. */
  storeToolOutput(
    root: string,
    content: string,
  ): Promise<{ id: string; path: string; bytes: number; lines: number; summary: string }>;
  /** Opsiyonel denetim kaydı — CLI'da yoktur (SQLite kapsam dışı). */
  audit?(entry: AuditEntry): Promise<void>;
}

/** ToolRuntime'ın araç modüllerinin kullandığı alt kümesi (test dostu). */
export type ToolRuntimeLike = Pick<
  ToolRuntime,
  | 'kind'
  | 'listDir'
  | 'readFile'
  | 'readFileFull'
  | 'writeFile'
  | 'applyPatch'
  | 'grep'
  | 'glob'
  | 'exec'
  | 'cancelExec'
  | 'storeToolOutput'
>;
