/**
 * A3 — takım worktree adlandırma yardımcıları (saf).
 *
 * Her yazma worker'ı `<kök>/.macrocode/worktrees/<run8>/<agentId>` yolunda,
 * `macrocode/<run8>/<agentId>` dalında koşar. Bu modül adların tek kaynağıdır;
 * Rust tarafı (`commands/git.rs`) aynı deseni doğrular (çift savunma).
 *
 * `run8`: koşu kimliğinin ilk 8 `[a-z0-9]` karakteri (UUID'nin ilk segmenti).
 * Agent kimlikleri `normalizeAgentId` çıktısıdır: `[a-z0-9-]`, başta/sonda
 * tire yok.
 */

/** Agent kimliği segmenti güvenli mi? (küçük harf, rakam, tire; tireyle bitmez). */
export function isSafeAgentSegment(raw: unknown): boolean {
  const s = String(raw ?? '');
  return /^[a-z0-9][a-z0-9-]*$/.test(s) && !s.endsWith('-') && s.length <= 40;
}

/** Koşu segmenti: kimlikten ilk 8 harf/rakam (yeterli yoksa soldan sıfırla). */
export function runSegment(runId: string): string {
  const clean = String(runId ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  return (clean + '00000000').slice(0, 8);
}

/** Worker dalı adı: `macrocode/<run8>/<agentId>`. */
export function teamBranchName(runId: string, agentId: string): string {
  return `macrocode/${runSegment(runId)}/${String(agentId).trim().toLowerCase()}`;
}

/** Ana kök içindeki worktree kökünün göreli yolu. */
export function teamWorktreeRelPath(runId: string, agentId: string): string {
  return `.macrocode/worktrees/${runSegment(runId)}/${String(agentId).trim().toLowerCase()}`;
}

/** Dal adından segmentler; takım dalı değilse `null`. */
export function parseTeamBranch(branch: unknown): { run: string; agentId: string } | null {
  const m = /^macrocode\/([a-z0-9]{8})\/([a-z0-9][a-z0-9-]*)$/.exec(String(branch ?? ''));
  if (!m) return null;
  if (!isSafeAgentSegment(m[2])) return null;
  return { run: m[1], agentId: m[2] };
}

/** Verilen dal MacroCode takım dalı mı? (merge/worktree kapılarının ortak deseni) */
export function isTeamBranch(branch: unknown): boolean {
  return parseTeamBranch(branch) !== null;
}

/** Mutlak kökü ve göreli yolu `/` ile birleştirir (Windows'ta da git kabul eder). */
export function joinRootRel(root: string, rel: string): string {
  const base = String(root ?? '')
    .replace(/\\/g, '/')
    .replace(/\/+$/, '');
  const r = String(rel ?? '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '');
  return base && r ? `${base}/${r}` : base || r;
}

/**
 * Dal adından beklenen worktree yolunu türetir. Merge çağrısında yol böyle
 * türetilir — model/çağıran yol veremez, yanlış eşleşme yapısal olarak imkânsız.
 */
export function teamWorktreePathForBranch(root: string, branch: string): string | null {
  const seg = parseTeamBranch(branch);
  if (!seg) return null;
  return joinRootRel(root, `.macrocode/worktrees/${seg.run}/${seg.agentId}`);
}

/** Yol karşılaştırması için normalize (sondaki `/`, eğik çizgi yönü). */
export function normalizeWorktreePath(p: unknown): string {
  return String(p ?? '')
    .replace(/\\/g, '/')
    .replace(/\/+$/, '')
    .toLowerCase();
}

export interface TeamWorktreeEntryLike {
  path: string;
  branch: string | null;
}

/**
 * Yetim worktree'ler: takım dalına ait ama canlı/bitmiş koşu kaydında
 * karşılığı olmayanlar (uygulama kapanmış ya da koşu temizlenmiş).
 * Merge bekleyen (kayıtlı) worktree'ler yetim sayılmaz.
 */
export function findOrphanTeamWorktrees(
  entries: readonly TeamWorktreeEntryLike[],
  knownPaths: readonly string[],
): TeamWorktreeEntryLike[] {
  const known = new Set(knownPaths.map(normalizeWorktreePath));
  return entries.filter((e) => isTeamBranch(e.branch) && !known.has(normalizeWorktreePath(e.path)));
}
