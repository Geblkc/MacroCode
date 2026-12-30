import { describe, expect, it } from 'vitest';
import {
  WRITE_SCOPE_ERROR_CODE,
  WRITE_SCOPE_TOOL_NAMES,
  isPathInWriteScope,
  normalizeWritePaths,
  writeScopeViolation,
} from './writeScope';

describe('A2 — normalizeWritePaths', () => {
  it('yolları normalize eder ve tekilleştirir', () => {
    expect(normalizeWritePaths(['src/lib/', '.\\src\\lib', 'src/lib'])).toEqual(['src/lib']);
  });

  it('güvensiz yolları atar (mutlak yol, .., bloklu dizin)', () => {
    expect(normalizeWritePaths(['/etc/passwd', '../x', '.git/hooks', 'src/ok'])).toEqual([
      'src/ok',
    ]);
  });

  it('dizi değilse/boşsa undefined döner (kapsam yok = kökün tamamı)', () => {
    expect(normalizeWritePaths(undefined)).toBeUndefined();
    expect(normalizeWritePaths('src')).toBeUndefined();
    expect(normalizeWritePaths([])).toBeUndefined();
    expect(normalizeWritePaths(['  '])).toBeUndefined();
  });

  it('bozuk öğeleri sessizce atlar', () => {
    expect(normalizeWritePaths([1, null, 'src/a.ts'])).toEqual(['src/a.ts']);
  });
});

describe('A2 — isPathInWriteScope', () => {
  const scope = ['src/lib/engine', 'docs'];

  it('kapsamın kendisi ve altındaki yollar içeridedir', () => {
    expect(isPathInWriteScope(scope, 'src/lib/engine/team.ts')).toBe(true);
    expect(isPathInWriteScope(scope, 'src/lib/engine')).toBe(true);
    expect(isPathInWriteScope(scope, 'docs/ARCHITECTURE.md')).toBe(true);
  });

  it('önek benzeyen ama kapsam dışı yollar reddedilir', () => {
    expect(isPathInWriteScope(scope, 'src/lib/engine2/x.ts')).toBe(false);
    expect(isPathInWriteScope(scope, 'src/lib')).toBe(false);
    expect(isPathInWriteScope(scope, 'src/App.tsx')).toBe(false);
  });

  it('normalize eder (ters eğik çizgi, baştaki ./)', () => {
    expect(isPathInWriteScope(scope, './docs\\GIT.md')).toBe(true);
  });

  it('boş hedef kapsam dışıdır', () => {
    expect(isPathInWriteScope(scope, '')).toBe(false);
  });
});

describe('A2 — writeScopeViolation', () => {
  const scope = ['src/lib/engine'];

  it('kapsam tanımsız/boşsa her çağrı serbesttir (geriye uyumlu)', () => {
    expect(writeScopeViolation(undefined, 'write_file', { path: 'src/App.tsx' })).toBeNull();
    expect(writeScopeViolation([], 'write_file', { path: 'src/App.tsx' })).toBeNull();
  });

  it('kapsam dışı yazma çağrısını kod ile reddeder', () => {
    const reason = writeScopeViolation(scope, 'write_file', { path: 'src/App.tsx' });
    expect(reason).toContain(WRITE_SCOPE_ERROR_CODE);
    expect(reason).toContain('src/App.tsx');
  });

  it('kapsam içi yazma çağrısına izin verir', () => {
    expect(writeScopeViolation(scope, 'write_file', { path: 'src/lib/engine/team.ts' })).toBeNull();
    expect(
      writeScopeViolation(scope, 'propose_patch', { path: 'src/lib/engine/team.ts' }),
    ).toBeNull();
    expect(writeScopeViolation(scope, 'edit_file', { path: 'src/lib/engine/x.ts' })).toBeNull();
  });

  it('yol taşımayan araçlar kapsamdan etkilenmez', () => {
    expect(writeScopeViolation(scope, 'read_file', { path: 'src/App.tsx' })).toBeNull();
    expect(writeScopeViolation(scope, 'grep', { pattern: 'x' })).toBeNull();
    expect(writeScopeViolation(scope, 'todo', { action: 'list' })).toBeNull();
    expect(writeScopeViolation(scope, 'create_snapshot', {})).toBeNull();
  });

  it('exec: kapsam dışı cwd reddedilir, kapsam içi serbest', () => {
    const bad = writeScopeViolation(scope, 'exec', { cmd: 'npm', args: ['test'], cwd: 'src' });
    expect(bad).toContain(WRITE_SCOPE_ERROR_CODE);
    expect(bad).toContain('"src"');
    expect(
      writeScopeViolation(scope, 'exec', { cmd: 'npm', args: ['test'], cwd: 'src/lib/engine' }),
    ).toBeNull();
    expect(
      writeScopeViolation(scope, 'exec', { cmd: 'npm', args: ['test'], cwd: './src/lib/engine/' }),
    ).toBeNull();
  });

  it('exec: cwd verilmemişse (kök) reddedilir — kapsam atlanmaz', () => {
    const reason = writeScopeViolation(scope, 'exec', { cmd: 'ls', args: [] });
    expect(reason).toContain(WRITE_SCOPE_ERROR_CODE);
    expect(reason).toContain('cwd');
    expect(reason).toContain('"src/lib/engine"');
  });

  it('exec: cwd kökü gösteriyorsa ("." ya da "./") reddedilir', () => {
    for (const cwd of ['.', './', ' . ', '']) {
      const reason = writeScopeViolation(scope, 'exec', { cmd: 'ls', args: [], cwd });
      expect(reason).toContain(WRITE_SCOPE_ERROR_CODE);
    }
  });

  it('exec: cwd içindeki ".." kapsamdan kaçış sayılır ve reddedilir', () => {
    const reason = writeScopeViolation(scope, 'exec', {
      cmd: 'ls',
      args: [],
      cwd: 'src/lib/engine/../../..',
    });
    expect(reason).toContain(WRITE_SCOPE_ERROR_CODE);
    expect(reason).toContain('..');
    // Kapsam içi görünen ama `..` ile dışarı çıkan yol da reddedilir.
    const escape = writeScopeViolation(scope, 'exec', {
      cmd: 'ls',
      args: [],
      cwd: 'src/lib/engine/../providers',
    });
    expect(escape).toContain(WRITE_SCOPE_ERROR_CODE);
  });

  it('kapsam tanımsız/boşken cwd verilmeyen exec serbest kalır (geriye uyumlu)', () => {
    expect(writeScopeViolation(undefined, 'exec', { cmd: 'ls', args: [] })).toBeNull();
    expect(writeScopeViolation([], 'exec', { cmd: 'ls', args: [], cwd: '.' })).toBeNull();
  });

  it('yol alanı olmayan yazma çağrısı kapsam kontrolünü atlar (policy reddeder)', () => {
    expect(writeScopeViolation(scope, 'write_file', {})).toBeNull();
    expect(writeScopeViolation(scope, 'write_file', undefined)).toBeNull();
  });

  it('kapsam listesi tüm yazma araçlarını kapsar', () => {
    expect(WRITE_SCOPE_TOOL_NAMES).toContain('exec');
    expect(WRITE_SCOPE_TOOL_NAMES).toContain('write_file');
    expect(WRITE_SCOPE_TOOL_NAMES).not.toContain('read_file');
  });
});
