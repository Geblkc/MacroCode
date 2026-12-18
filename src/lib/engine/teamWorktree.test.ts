import { describe, expect, it } from 'vitest';
import {
  findOrphanTeamWorktrees,
  isSafeAgentSegment,
  isTeamBranch,
  joinRootRel,
  parseTeamBranch,
  runSegment,
  teamBranchName,
  teamWorktreePathForBranch,
  teamWorktreeRelPath,
} from './teamWorktree';

describe('A3 — takım worktree adlandırma', () => {
  it('koşu kimliğinden 8 karakterlik segment üretir', () => {
    expect(runSegment('3fa85f64-5717-4562-b3fc-2c963f66afa6')).toBe('3fa85f64');
    expect(runSegment('ABCDEF12-3456')).toBe('abcdef12');
    expect(runSegment('x')).toBe('x0000000');
    expect(runSegment('')).toBe('00000000');
  });

  it('dal ve göreli yol aynı segmentleri taşır', () => {
    const runId = '3fa85f64-5717-4562';
    expect(teamBranchName(runId, 'Reviewer')).toBe('macrocode/3fa85f64/reviewer');
    expect(teamWorktreeRelPath(runId, 'reviewer')).toBe('.macrocode/worktrees/3fa85f64/reviewer');
  });

  it('parseTeamBranch yalnız takım dallarını çözer', () => {
    expect(parseTeamBranch('macrocode/3fa85f64/reviewer')).toEqual({
      run: '3fa85f64',
      agentId: 'reviewer',
    });
    expect(parseTeamBranch('feature/x')).toBeNull();
    expect(parseTeamBranch('macrocode/3fa85f64/../evil')).toBeNull();
    expect(parseTeamBranch('macrocode/short/agent')).toBeNull();
    expect(parseTeamBranch('macrocode/3FA85F64/agent')).toBeNull();
    expect(parseTeamBranch('macrocode/3fa85f64/-bad')).toBeNull();
    expect(parseTeamBranch('macrocode/3fa85f64/bad-')).toBeNull();
    expect(parseTeamBranch(null)).toBeNull();
    expect(isTeamBranch('macrocode/abcdef12/worker-2')).toBe(true);
  });

  it('agent segmenti kuralları', () => {
    expect(isSafeAgentSegment('a')).toBe(true);
    expect(isSafeAgentSegment('worker-2')).toBe(true);
    expect(isSafeAgentSegment('-x')).toBe(false);
    expect(isSafeAgentSegment('x y')).toBe(false);
    expect(isSafeAgentSegment('')).toBe(false);
    expect(isSafeAgentSegment('a'.repeat(41))).toBe(false);
  });

  it('dal → beklenen worktree yolu (çağıran yol veremez)', () => {
    expect(teamWorktreePathForBranch('/repo', 'macrocode/3fa85f64/rev')).toBe(
      '/repo/.macrocode/worktrees/3fa85f64/rev',
    );
    expect(teamWorktreePathForBranch('/repo/', 'main')).toBeNull();
    expect(joinRootRel('C:\\repo\\', '.macrocode/worktrees/x/y')).toBe(
      'C:/repo/.macrocode/worktrees/x/y',
    );
  });

  it('yetimler: canlı kayıtlarda karşılığı olmayan takım worktree’leri', () => {
    const entries = [
      { path: '/repo/.macrocode/worktrees/aaaaaaaa/w1', branch: 'macrocode/aaaaaaaa/w1' },
      { path: '/repo/.macrocode/worktrees/bbbbbbbb/w2', branch: 'macrocode/bbbbbbbb/w2' },
      { path: '/repo/.macrocode/worktrees/cccccccc/w3', branch: 'feature/w3' },
      { path: '/elsewhere', branch: null },
    ];
    // w1 kayıtlı (merge bekliyor) → yetim değil; w3 takım dalı değil.
    expect(
      findOrphanTeamWorktrees(entries, ['/repo/.macrocode/worktrees/aaaaaaaa/w1/']).map(
        (e) => e.branch,
      ),
    ).toEqual(['macrocode/bbbbbbbb/w2']);
    // Windows eğik çizgisi de eşleşir.
    expect(
      findOrphanTeamWorktrees(entries, ['\\repo\\.macrocode\\worktrees\\aaaaaaaa\\w1']),
    ).toHaveLength(1);
  });
});
