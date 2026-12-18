/**
 * Git entegrasyonu — Rust (`commands/git.rs`) sözleşmesinin TS karşılıkları.
 *
 * Rust tarafı `#[serde(rename_all = "camelCase")]` kullanır; Tauri v2 çok
 * kelimeli parametreleri de camelCase'e çevirir (`contextLines` gibi).
 */

export interface GitError {
  code: string;
  message: string;
}

export interface GitRepoInfo {
  installed: boolean;
  version: string | null;
  isRepo: boolean;
  /** Workspace dışındaki (üst) repo kökü — yalnızca yönlendirme. */
  repoRoot: string | null;
  bare: boolean;
  branch: string | null;
  detached: boolean;
  head: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  /** merge | rebase | cherry-pick | revert | bisect */
  operation: string | null;
  /** Workspace bir üst repo'nun altındaysa true (mutasyon kapalı). */
  outsideRepo: boolean;
}

export type GitFileKind = 'added' | 'modified' | 'deleted' | 'renamed' | 'untracked' | 'conflicted';

export interface GitFile {
  path: string;
  origPath: string | null;
  indexStatus: string;
  worktreeStatus: string;
  staged: boolean;
  unstaged: boolean;
  kind: GitFileKind;
}

export interface GitStatus {
  branch: string;
  detached: boolean;
  head: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  files: GitFile[];
  clean: boolean;
  operation: string | null;
}

export interface GitDiff {
  path: string | null;
  staged: boolean;
  text: string;
  binary: boolean;
  truncated: boolean;
  untracked: boolean;
}

export interface GitCommit {
  sha: string;
  short: string;
  author: string;
  email: string;
  timestamp: number;
  subject: string;
  body: string;
}

export interface GitCommitDetail {
  sha: string;
  text: string;
  truncated: boolean;
}

export interface GitBranch {
  name: string;
  full: string;
  sha: string;
  upstream: string | null;
  current: boolean;
  remote: boolean;
}

export interface GitRemote {
  name: string;
  url: string;
}

/** A3 — bir git worktree girdisi (`git worktree list --porcelain`). */
export interface GitWorktreeEntry {
  /** Worktree kökünün mutlak yolu. */
  path: string;
  /** Dal adı (`refs/heads/` önekli değil); detached ise `null`. */
  branch: string | null;
  /** HEAD commit SHA'sı (biliniyorsa). */
  head: string | null;
}

/** A3 — merge öncesi dal özeti (onay kartı + rapor için). */
export interface TeamMergePreview {
  branch: string;
  /** `HEAD...branch` farkındaki dosya sayısı. */
  fileCount: number;
  /** Değişen dosyalar (en fazla 500). */
  files: string[];
  insertions: number;
  deletions: number;
}

export type TeamMergeStatus = 'merged' | 'already-merged' | 'conflict' | 'dirty' | 'error';

/**
 * A3 — atomic merge sonucu. Çakışma/dirty durumunda ana kökte hiçbir dosya
 * değişmez; worktree korunur (kullanıcı karar verir).
 */
export interface TeamMergeResult {
  status: TeamMergeStatus;
  branch: string;
  /** İnsan okunur ayrıntı (model raporuna gider). */
  message: string;
  /** Merge başarısızsa çakışan dosyalar. */
  conflictedFiles: string[];
  /** Merge commit SHA'sı (yalnız `merged`). */
  commitSha: string | null;
  fileCount: number;
  insertions: number;
  deletions: number;
}

export type GitTab = 'changes' | 'history' | 'branches';
