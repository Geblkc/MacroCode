import { describe, expect, it } from 'vitest';
import {
  allowedCommands,
  decideTool,
  execApprovalWarning,
  execFileArgViolation,
  FILE_ARG_CMDS,
  gitPathArgs,
  isBlockedFile,
  isExecAllowed,
  isPathSafe,
  isReadOnlyExec,
  isRmSafe,
  parseCustomAllowList,
  parseCustomLine,
} from './policy';
import rawAllowlist from './allowlist.json';

describe('Faz C — policy', () => {
  it('../ ve mutlak yol reddedilir', () => {
    expect(isPathSafe('../etc/passwd')).toBe(false);
    expect(isPathSafe('/etc/passwd')).toBe(false);
    expect(isPathSafe('src/App.tsx')).toBe(true);
    expect(isPathSafe('')).toBe(true);
  });

  it('secret dosyalar reddedilir', () => {
    expect(isPathSafe('.env')).toBe(false);
    expect(isPathSafe('keys.json')).toBe(false);
  });

  it('Y1 (Faz 2): bloklu dizinler her bileşende reddedilir', () => {
    // isPathSafe — okuma ve yazma aynı kapıdan geçer.
    expect(isPathSafe('.git/config')).toBe(false);
    expect(isPathSafe('.git')).toBe(false);
    expect(isPathSafe('alt/.git/hooks/pre-commit')).toBe(false);
    expect(isPathSafe('node_modules/x.js')).toBe(false);
    expect(isPathSafe('.macrocode/backups/manifest.json')).toBe(false);
    expect(isPathSafe('target/debug/binary')).toBe(false);
    expect(isPathSafe('src/app.ts')).toBe(true);

    // decideTool: read/grep/glob autoApproved YOLU bu kez kapanır.
    expect(decideTool('read_file', { path: '.git/config' }, 'manual').allowed).toBe(false);
    expect(decideTool('grep', { pattern: 'token', path: '.git' }, 'manual').allowed).toBe(false);
    expect(decideTool('glob', { pattern: '**/*', path: '.git' }, 'manual').allowed).toBe(false);

    // Yazma araçları da reddedilir (auto-edit modunda bile).
    expect(decideTool('write_file', { path: '.git/hooks/pre-commit' }, 'auto-edit').allowed).toBe(
      false,
    );
    expect(decideTool('edit_file', { path: '.git/config' }, 'auto-edit').allowed).toBe(false);
    expect(decideTool('propose_patch', { path: '.git/config' }, 'auto-edit').allowed).toBe(false);
  });

  it('H2: blok listeleri büyük/küçük harf duyarlı değil (macOS/Windows bypass)', () => {
    // isPathSafe / isBlockedDir
    expect(isPathSafe('.GIT/config')).toBe(false);
    expect(isPathSafe('Node_Modules/x.js')).toBe(false);
    expect(isPathSafe('alt/.Git/hooks/pre-commit')).toBe(false);
    // isBlockedFile (dosya adı + .env. öneki)
    expect(isBlockedFile('KEYS.JSON')).toBe(true);
    expect(isBlockedFile('.ENV.local')).toBe(true);
    // decideTool yolu da aynı duyarlılıkta.
    expect(decideTool('read_file', { path: '.GIT/config' }, 'manual').allowed).toBe(false);
    expect(decideTool('write_file', { path: '.GIT/hooks/pre-commit' }, 'auto-edit').allowed).toBe(
      false,
    );
    // exec dosya argümanı jail'i (Rust `check_file_arg` ile senkron).
    expect(execFileArgViolation('cat', ['.GIT/config'])).not.toBeNull();
    expect(execFileArgViolation('cat', ['KEYS.JSON'])).not.toBeNull();
    expect(execFileArgViolation('cat', ['.ENV.local'])).not.toBeNull();
    expect(execFileArgViolation('cat', ['src/app.ts'])).toBeNull();
    // Doğru davranış korunur: gerçekçi olmayan adlar hâlâ geçer.
    expect(isPathSafe('src/app.ts')).toBe(true);
  });

  it('M4: genişletilmiş blok listeleri (dosya, dizin, uzantı)', () => {
    // Dizinler.
    expect(isPathSafe('.ssh/id_rsa')).toBe(false);
    expect(isPathSafe('.aws/credentials')).toBe(false);
    expect(isPathSafe('.gnupg/secring.gpg')).toBe(false);
    expect(isPathSafe('.kube/config')).toBe(false);
    expect(isPathSafe('.docker/config.json')).toBe(false);
    // Dosya adları.
    expect(isBlockedFile('.netrc')).toBe(true);
    expect(isBlockedFile('.git-credentials')).toBe(true);
    expect(isBlockedFile('.pypirc')).toBe(true);
    expect(isBlockedFile('.htpasswd')).toBe(true);
    expect(isBlockedFile('.pgpass')).toBe(true);
    expect(isBlockedFile('service-account.json')).toBe(true);
    expect(isBlockedFile('.vault-token')).toBe(true);
    // Uzantılar.
    expect(isPathSafe('certs/vault.kdbx')).toBe(false);
    expect(isPathSafe('certs/client.p8')).toBe(false);
    expect(isPathSafe('certs/keystore.jks')).toBe(false);
    expect(isPathSafe('certs/server.ppk')).toBe(false);
    expect(isPathSafe('vpn/profile.ovpn')).toBe(false);
    // Meşru yollar etkilenmez.
    expect(isPathSafe('src/app.ts')).toBe(true);
    expect(isPathSafe('docs/aws-setup.md')).toBe(true);
  });

  it('read/list/grep auto-approved', () => {
    expect(decideTool('read_file', { path: 'src/a.ts' }, 'manual').autoApproved).toBe(true);
    expect(decideTool('read_file', { path: '../x' }, 'manual').allowed).toBe(false);
  });

  it('Faz 2: LSP araçları salt-okunur ve yol kapısından geçer', () => {
    for (const name of ['lsp_diagnostics', 'lsp_definition', 'lsp_references', 'lsp_hover']) {
      expect(decideTool(name, { path: 'src/a.ts' }, 'manual').autoApproved).toBe(true);
      expect(decideTool(name, { path: '../outside.ts' }, 'manual').allowed).toBe(false);
      expect(decideTool(name, { path: '.env' }, 'manual').allowed).toBe(false);
    }
  });

  it('read_file managed artifact yoluna izin verir, normal .macrocode kapalı kalır', () => {
    expect(
      decideTool('read_file', { path: '.macrocode/tool-outputs/tool-output-abc_123.log' }, 'manual')
        .allowed,
    ).toBe(true);
    expect(decideTool('read_file', { path: '.macrocode/context.md' }, 'manual').allowed).toBe(
      false,
    );
    expect(
      decideTool('read_file', { path: '.macrocode/tool-outputs/../../outside.log' }, 'manual')
        .allowed,
    ).toBe(false);
    expect(
      decideTool(
        'read_file',
        { path: '/tmp/macrocode-artifacts/proj-abc123/tool-output-abc.log' },
        'manual',
      ).allowed,
    ).toBe(true);
    expect(decideTool('read_file', { path: '/etc/passwd' }, 'manual').allowed).toBe(false);
    expect(
      decideTool('read_file', { path: '/tmp/evil/tool-output-abc.log' }, 'manual').allowed,
    ).toBe(false);
    expect(decideTool('grep', { path: '.macrocode/tool-outputs' }, 'manual').allowed).toBe(false);
  });

  it("M6: git dosya argümanı jail'i (--, rev:path, -F/--output)", () => {
    expect(gitPathArgs(['show', 'HEAD:src/app.ts'])).toContain('src/app.ts');
    expect(gitPathArgs(['log', '--', '.env'])).toContain('.env');
    expect(gitPathArgs(['commit', '-F', 'mesaj.txt'])).toContain('mesaj.txt');
    expect(gitPathArgs(['diff', '--output=/tmp/x', 'HEAD'])).toContain('/tmp/x');
    expect(gitPathArgs(['add', 'src/app.ts'])).toContain('src/app.ts');
    // Tehlikeli okuma/yazma yolları.
    expect(execFileArgViolation('git', ['diff', '--no-index', '/etc/passwd', 'x'])).not.toBeNull();
    expect(execFileArgViolation('git', ['commit', '-F', '/etc/passwd'])).not.toBeNull();
    expect(execFileArgViolation('git', ['commit', '--file=/etc/passwd'])).not.toBeNull();
    expect(execFileArgViolation('git', ['show', 'HEAD:.env'])).not.toBeNull();
    expect(execFileArgViolation('git', ['log', '--', '.env'])).not.toBeNull();
    expect(execFileArgViolation('git', ['diff', '--output=/tmp/x', 'HEAD'])).not.toBeNull();
    expect(execFileArgViolation('git', ['add', '.ssh/id_rsa'])).not.toBeNull();
    expect(execFileArgViolation('git', ['add', '../x'])).not.toBeNull();
    expect(execFileArgViolation('git', ['-C', '../x', 'status'])).not.toBeNull();
    expect(execFileArgViolation('git', ['--git-dir=/etc', 'status'])).not.toBeNull();
    expect(execFileArgViolation('git', ['--exec-path=/tmp', 'status'])).not.toBeNull();
    // Meşru kullanım etkilenmez.
    expect(execFileArgViolation('git', ['status'])).toBeNull();
    expect(execFileArgViolation('git', ['show', 'HEAD:src/app.ts'])).toBeNull();
    expect(execFileArgViolation('git', ['diff', 'src/a.ts', 'src/b.ts'])).toBeNull();
    expect(execFileArgViolation('git', ['log', '--', 'src'])).toBeNull();
    // `-m` değeri mesajdır, yol değil.
    expect(execFileArgViolation('git', ['commit', '-m', 'fix: ../tmp'])).toBeNull();
    expect(execFileArgViolation('git', ['add', 'src/app.ts'])).toBeNull();
    // decideTool üzerinden de kapalı.
    expect(
      decideTool('exec', { cmd: 'git', args: ['diff', '--no-index', '/etc/passwd', 'x'] }, 'manual')
        .allowed,
    ).toBe(false);
  });

  it('exec allowlist dışı yasak', () => {
    expect(isExecAllowed('rm', ['-rf'])).toBe(false);
    expect(isExecAllowed('sudo', [])).toBe(false);
    expect(isExecAllowed('npm', ['--version'])).toBe(true);
    expect(isExecAllowed('git', ['status'])).toBe(true);
    expect(decideTool('exec', { cmd: 'rm', args: [] }, 'manual').allowed).toBe(false);
  });

  it('izin listesinde olmayan komut onay kartına düşer (unlisted)', () => {
    // Kullanıcı onayıyla çalıştırılabilsin: reddedilmez, onay ister.
    const d = decideTool('exec', { cmd: 'bash', args: ['-lc', 'ls'] }, 'manual');
    expect(d.allowed).toBe(true);
    expect(d.autoApproved).toBe(false);
    expect(d.unlisted).toBe(true);

    // İzin listesindeki komut unlisted değildir.
    const ok = decideTool('exec', { cmd: 'npm', args: ['--version'] }, 'manual');
    expect(ok.allowed).toBe(true);
    expect(ok.unlisted).toBeFalsy();

    // Prefix eşleşmeyen yerleşik komut da unlisted sayılır (ör. `cargo run`).
    const cargo = decideTool('exec', { cmd: 'cargo', args: ['run'] }, 'manual');
    expect(cargo.unlisted).toBe(true);

    // Kullanıcı ek allowlist'i komutu izinli yapar → unlisted olmaz.
    const extra = { bash: [['-lc']] };
    const allowed = decideTool('exec', { cmd: 'bash', args: ['-lc', 'ls'] }, 'manual', extra);
    expect(allowed.unlisted).toBeFalsy();

    // Sert kilitler onayla da geçmez.
    expect(decideTool('exec', { cmd: 'rm', args: ['-rf'] }, 'manual').allowed).toBe(false);
    expect(
      decideTool('exec', { cmd: 'find', args: ['.', '-exec', 'sh', '-c', 'id'] }, 'manual').allowed,
    ).toBe(false);
    expect(decideTool('exec', { cmd: 'cat', args: ['/etc/passwd'] }, 'manual').allowed).toBe(false);
    // Salt-okunur modda exec tamamen kapalı.
    expect(decideTool('exec', { cmd: 'bash', args: [] }, 'auto-read').allowed).toBe(false);
  });

  it('Faz 3: geniş allowlist satırları', () => {
    expect(isExecAllowed('git', ['push'])).toBe(true);
    expect(isExecAllowed('git', ['add', '.'])).toBe(true);
    expect(isExecAllowed('cargo', ['clippy'])).toBe(true);
    expect(isExecAllowed('pytest', ['-k', 'x'])).toBe(true);
    expect(isExecAllowed('tsc', ['--noEmit'])).toBe(true);
    expect(isExecAllowed('go', ['test', './...'])).toBe(true);
    expect(isExecAllowed('rg', ['desen'])).toBe(true);
    expect(isExecAllowed('pip', ['install', 'p'])).toBe(true);
    expect(isExecAllowed('pip', ['uninstall', 'p'])).toBe(false);
    expect(isExecAllowed('cargo', ['run'])).toBe(false);
  });

  it('Faz 3: rm -i kabul, rm -rf/-r/--force ret', () => {
    expect(isRmSafe(['-i', 'dosya'])).toBe(true);
    expect(isExecAllowed('rm', ['-i', 'dosya'])).toBe(true);
    expect(isRmSafe(['-rf', '/'])).toBe(false);
    expect(isRmSafe(['-i', '-rf', 'dosya'])).toBe(false);
    expect(isRmSafe(['dosya'])).toBe(false);
    expect(isRmSafe(['-i', '--force'])).toBe(false);
    expect(decideTool('exec', { cmd: 'rm', args: ['-rf'] }, 'manual').allowed).toBe(false);
    expect(decideTool('exec', { cmd: 'rm', args: ['-i', 'a'] }, 'manual').allowed).toBe(true);
  });

  it('Faz 3 drift: TS tablosu allowlist.json ile birebir aynı', () => {
    const {
      _note: _n,
      _predicates: _p,
      _readOnly: _r,
      ...json
    } = rawAllowlist as unknown as Record<string, string[][]> & {
      _predicates: Record<string, string[]>;
      _readOnly: Record<string, string[][]>;
    };
    void _n;
    void _p;
    void _r;
    expect(allowedCommands()).toEqual(json);
    // JSON'daki her komut TS'de tanınır: ilk prefix geçerli sayılır.
    for (const [cmd, prefixes] of Object.entries(json)) {
      if (cmd === 'rm') {
        expect(isExecAllowed(cmd, ['-i', 'x'])).toBe(true);
        continue;
      }
      const sample = prefixes.length === 0 ? ['ornek-arg'] : [...prefixes[0], 'ekstra'];
      expect(isExecAllowed(cmd, sample)).toBe(true);
    }
  });

  it('O7: komut-çalıştıran flagler reddedilir (find -exec, rg --pre)', () => {
    // decideTool seviyesinde: onay kartına hiç düşmez.
    const jail = (cmd: string, a: string[]) =>
      decideTool('exec', { cmd, args: a }, 'manual').allowed;
    expect(jail('find', ['.', '-exec', 'sh', '-c', 'id'])).toBe(false);
    expect(jail('find', ['.', '-execdir', 'id'])).toBe(false);
    expect(jail('find', ['.', '-ok', 'sh', '{}', ';'])).toBe(false);
    expect(jail('find', ['.', '-okdir', 'id'])).toBe(false);
    expect(jail('rg', ['--pre', 'kotu.sh', 'desen'])).toBe(false);
    expect(jail('rg', ['--pre=sh', 'desen'])).toBe(false);
    expect(jail('rg', ['--pre-glob', '*.txt', 'desen'])).toBe(false);
    const predReason = decideTool('exec', { cmd: 'find', args: ['.', '-exec', 'id'] }, 'manual');
    expect(predReason.reason).toMatch(/komut çalıştırabilir/);
    // Normal kullanım etkilenmez.
    expect(jail('find', ['.', '-name', '*.ts'])).toBe(true);
    expect(jail('rg', ['desen', '-g', '*.ts'])).toBe(true);
    expect(jail('rg', ['--pretty'])).toBe(true);
  });

  it('O7: ek-allowlist komut-çalıştıran flagleri açamaz', () => {
    const extra = parseCustomAllowList(['find -name', 'rg']);
    expect(isExecAllowed('find', ['-name', 'x', '-exec', 'id'], extra)).toBe(true); // isExecAllowed serbest
    // ama decideTool kalıcı olarak reddeder (rm kuralıyla aynı sertlik).
    expect(
      decideTool('exec', { cmd: 'find', args: ['-name', 'x', '-exec', 'id'] }, 'manual', extra)
        .allowed,
    ).toBe(false);
    expect(
      decideTool('exec', { cmd: 'rg', args: ['--pre', 'x.sh', 'd'] }, 'manual', extra).allowed,
    ).toBe(false);
    expect(decideTool('exec', { cmd: 'find', args: ['-name', 'x'] }, 'manual', extra).allowed).toBe(
      true,
    );
  });

  it('O7: rm bayrak kümesi char-üyeliği ("-1f" tarzı da reddedilir)', () => {
    expect(isRmSafe(['-i', '-1f', 'x'])).toBe(false);
    expect(isRmSafe(['-i', '-1r', 'x'])).toBe(false);
    expect(isRmSafe(['-i', '-1', 'x'])).toBe(true);
    expect(isRmSafe(['-i', '-fi', 'x'])).toBe(false);
  });

  it('O7: git diff --no-index / --output onay uyarısı üretir', () => {
    expect(execApprovalWarning('git', ['diff', '--no-index', 'a', 'b'])).toMatch(/no-index/);
    expect(execApprovalWarning('git', ['log', '--output=x'])).toMatch(/workspace dışına/);
    expect(execApprovalWarning('git', ['diff'])).toBeNull();
    expect(execApprovalWarning('git', ['status'])).toBeNull();
  });

  it('Faz 3: glob auto, write_file auto-edit dışında onaylı, todo auto', () => {
    expect(decideTool('glob', { pattern: '*.ts' }, 'manual').autoApproved).toBe(true);
    expect(decideTool('glob', { pattern: '../x' }, 'manual').allowed).toBe(false);
    expect(decideTool('write_file', { path: 'yeni.ts' }, 'manual').autoApproved).toBe(false);
    expect(decideTool('write_file', { path: 'yeni.ts' }, 'auto-edit').autoApproved).toBe(true);
    expect(decideTool('todo', { action: 'list' }, 'manual')).toMatchObject({
      allowed: true,
      autoApproved: true,
    });
    expect(decideTool('plan', { steps: ['a'] }, 'manual')).toMatchObject({
      allowed: true,
      autoApproved: true,
    });
  });

  it('full-access: manual modda yazma araçları onaysız, auto-read yine salt-okunur', () => {
    const writes = ['write_file', 'edit_file', 'propose_patch', 'create_snapshot'] as const;
    for (const name of writes) {
      expect(
        decideTool(name, { path: 'a.ts', content: 'x' }, 'manual', {}, 'full-access'),
      ).toMatchObject({ allowed: true, autoApproved: true });
      expect(
        decideTool(name, { path: 'a.ts', content: 'x' }, 'auto-read', {}, 'full-access'),
      ).toMatchObject({ allowed: false });
    }
    // Diğer kademelerde manual yazma onayı korunur.
    expect(decideTool('write_file', { path: 'a.ts' }, 'manual', {}, 'ask').autoApproved).toBe(
      false,
    );
    expect(decideTool('write_file', { path: 'a.ts' }, 'manual', {}, 'off').autoApproved).toBe(
      false,
    );
  });

  it('delegate: manual modda kullanıcı onaylı, auto-edit/auto-read de otomatik', () => {
    const args = { tasks: [{ agent: 'w1', task: 'incele' }] };
    // Ön bulgu: delegate dalı yoktu → bilinmeyen araç sayılıp tamamen reddediliyordu.
    expect(decideTool('delegate', args, 'manual')).toMatchObject({
      allowed: true,
      autoApproved: false,
    });
    expect(decideTool('delegate', args, 'auto-edit')).toMatchObject({
      allowed: true,
      autoApproved: true,
    });
    // auto-read salt-okunur keşif modu: delegate subagent gibi otomatik
    // (yazabilen worker zaten auto-edit şartından başlarken düşer).
    expect(decideTool('delegate', args, 'auto-read')).toMatchObject({
      allowed: true,
      autoApproved: true,
    });
  });

  it('A3 merge_worker: her modda onaylı (auto-edit bile), auto-read kapalı', () => {
    const branch = 'macrocode/abcdef12/w1';
    for (const mode of ['manual', 'auto-edit'] as const) {
      expect(decideTool('merge_worker', { branch }, mode)).toMatchObject({
        allowed: true,
        autoApproved: false,
      });
    }
    expect(decideTool('merge_worker', { branch }, 'auto-read').allowed).toBe(false);
    // Takım dalı deseni dışı ad reddedilir (herhangi bir dal merge edilemez).
    expect(decideTool('merge_worker', { branch: 'main' }, 'manual').allowed).toBe(false);
    expect(decideTool('merge_worker', { branch: '../x' }, 'manual').allowed).toBe(false);
    expect(decideTool('merge_worker', {}, 'manual').allowed).toBe(false);
  });

  it('exec hiçbir modda otomatik onaylanmaz (O6)', () => {
    const dManual = decideTool('exec', { cmd: 'npm', args: ['--version'] }, 'manual');
    expect(dManual.allowed).toBe(true);
    expect(dManual.autoApproved).toBe(false);

    const dAutoEdit = decideTool('exec', { cmd: 'npm', args: ['--version'] }, 'auto-edit');
    expect(dAutoEdit.allowed).toBe(true);
    expect(dAutoEdit.autoApproved).toBe(false);

    // Faz 12 B.7: `auto-read` artık gerçek bir salt-okunur mod → exec **reddedilir**
    // (onay istenmez; hiç çalışmaz). O6 kuralı (otomatik onay yok) korunur.
    const dAutoRead = decideTool('exec', { cmd: 'npm', args: ['--version'] }, 'auto-read');
    expect(dAutoRead.allowed).toBe(false);
    expect(dAutoRead.autoApproved).toBeFalsy();
  });

  it("O1 (Faz 4): dosya argümanı jaili decideTool'da", () => {
    const jail = (cmd: string, a: string[]) =>
      decideTool('exec', { cmd, args: a }, 'manual').allowed;
    // Mutlak yol / ../ / bloklu — onay da aşılamaz (policy kararı allowed:false).
    expect(jail('cat', ['/etc/passwd'])).toBe(false);
    expect(jail('cat', ['../../.ssh/id_rsa'])).toBe(false);
    expect(jail('cat', ['.env'])).toBe(false);
    expect(jail('cat', ['.git/config'])).toBe(false);
    expect(jail('find', ['/'])).toBe(false);
    expect(jail('rg', ['token', '.git'])).toBe(false);
    expect(jail('head', ['-n', '5', '/var/log/syslog'])).toBe(false);
    expect(jail('cat', ['sertifika.pem'])).toBe(false);
    // rm jail'i
    expect(jail('rm', ['-i', '/etc/hosts'])).toBe(false);
    expect(jail('rm', ['-i', '../disari.txt'])).toBe(false);
    // Normal kullanım
    expect(jail('cat', ['src/app.ts'])).toBe(true);
    expect(jail('find', ['.', '-name', '*.ts'])).toBe(true);
    expect(jail('rg', ['desen', 'src'])).toBe(true);
    expect(jail('ls', ['-la'])).toBe(true);
    // Desen bayraklarının değerleri yol gibi denetlenmez (yanlış ret düzeltmesi).
    expect(jail('rg', ['--glob', '!**/.git/**', 'token', 'src'])).toBe(true);
    expect(jail('rg', ['-g', '*.pem', 'token'])).toBe(true);
    expect(jail('rg', ['--glob=!**/node_modules/**', 'token'])).toBe(true);
    expect(jail('find', ['.', '-path', '*/node_modules/*', '-prune'])).toBe(true);
    expect(jail('find', ['.', '-name', '*.pem'])).toBe(true);
    // Glob'lu OPERAND muaf değildir: gizli dosya hedefi hâlâ reddedilir.
    expect(jail('cat', ['*.pem'])).toBe(false);
    // Desen bayrağından sonra gelen gerçek operand denetlenir.
    expect(jail('rg', ['--glob', '*.ts', 'token', '.git'])).toBe(false);
    // Dosya argümanı olmayan komut etkilenmez
    expect(jail('echo', ['/bir/yol'])).toBe(true);
    expect(jail('npm', ['test'])).toBe(true);
  });

  it('B2: eslint/tsc de dosya argümanı jailine tabi (Rust FILE_ARG_CMDS senkron)', () => {
    const jail = (cmd: string, a: string[]) =>
      decideTool('exec', { cmd, args: a }, 'manual').allowed;
    // Rust `FILE_ARG_CMDS` ile birebir aynı olmalı.
    expect([...FILE_ARG_CMDS].sort()).toEqual(
      [
        'cat',
        'eslint',
        'find',
        'head',
        'ls',
        'mkdir',
        'prettier',
        'rg',
        'tail',
        'touch',
        'tsc',
        'wc',
      ].sort(),
    );
    // Mutlak yol / ../ / bloklu dosya reddedilir.
    expect(jail('eslint', ['/etc/passwd'])).toBe(false);
    expect(jail('eslint', ['../dis/x.js'])).toBe(false);
    expect(jail('eslint', ['.env'])).toBe(false);
    expect(jail('eslint', ['.git/config'])).toBe(false);
    expect(jail('tsc', ['/tmp/x.ts'])).toBe(false);
    expect(jail('tsc', ['../../kacis.ts'])).toBe(false);
    // Meşru kullanım bozulmaz.
    expect(jail('eslint', ['src/**/*.ts'])).toBe(true);
    expect(jail('eslint', ['--fix', 'src/a.ts'])).toBe(true);
    expect(jail('tsc', ['--noEmit'])).toBe(true);
  });
  it('O1 (Faz 4): onay uyarısı — yapı gereği kod çalıştıran komutlar', () => {
    expect(execApprovalWarning('npm', ['run', 'build'])).toMatch(/package\.json/);
    expect(execApprovalWarning('npm', ['test'])).toMatch(/package\.json/);
    expect(execApprovalWarning('pip', ['install', 'p'])).toBeTruthy();
    expect(execApprovalWarning('cargo', ['run'])).toBeTruthy();
    expect(execApprovalWarning('git', ['push'])).toBeTruthy();
    expect(execApprovalWarning('git', ['status'])).toBeNull();
    expect(execApprovalWarning('cat', ['src/a.ts'])).toBeNull();
    expect(execApprovalWarning('ls', [])).toBeNull();
  });

  it('Faz 6: custom allowlist satırları', () => {
    expect(parseCustomLine('docker ps')).toEqual(['docker', ['ps']]);
    expect(parseCustomLine('htop')).toEqual(['htop', []]);
    expect(parseCustomLine('rm -rf')).toBeNull();
    expect(parseCustomLine('# yorum')).toBeNull();
    const extra = parseCustomAllowList(['docker ps', 'rm -rf', '']);
    expect(isExecAllowed('docker', ['ps'], extra)).toBe(true);
    expect(isExecAllowed('docker', ['rm'], extra)).toBe(false);
    expect(isExecAllowed('rm', ['-rf'], extra)).toBe(false);
    expect(decideTool('exec', { cmd: 'docker', args: ['ps'] }, 'manual', extra).allowed).toBe(true);
  });

  it('Faz 8 L3: yerleşik tablo ile kullanıcı tablosu birleşik (OR) uygulanır', () => {
    // `cargo run` yerleşik tabloda yok (yalnız check/test/build/clippy) → ek tablo şart.
    const extra = parseCustomAllowList(['cargo run']);
    expect(isExecAllowed('cargo', ['run'], extra)).toBe(true);
    // Ek tablo olmadan aynı komut reddedilir.
    expect(isExecAllowed('cargo', ['run'])).toBe(false);
    // Yerleşik izinler korunur.
    expect(isExecAllowed('cargo', ['check'], extra)).toBe(true);
    // Hiçbir tabloda olmayan kombinasyon reddedilir.
    expect(isExecAllowed('cargo', ['bench'], extra)).toBe(false);
    // `git fetch` benzeri: yerleşik tablo prefix listesinde olmayan alt komut.
    const ex2 = parseCustomAllowList(['git fetch']);
    expect(isExecAllowed('git', ['fetch'], ex2)).toBe(true);
    expect(isExecAllowed('git', ['fetch'])).toBe(false);
  });

  it('Faz 12 B.7: auto-read = salt-okunur mod (yazma ve exec kapalı)', () => {
    // Yazma araçları reddedilir (onay istenmez — hiç çalışmazlar).
    for (const name of ['propose_patch', 'edit_file', 'write_file']) {
      const d = decideTool(name, { path: 'a.ts', content: 'x' }, 'auto-read');
      expect(d.allowed, name).toBe(false);
      expect(d.reason).toMatch(/salt-okunur/);
    }
    // Komut çalıştırma kapalı.
    const ex = decideTool('exec', { cmd: 'ls', args: [] }, 'auto-read');
    expect(ex.allowed).toBe(false);
    expect(ex.reason).toMatch(/salt-okunur/);
    // Okuma araçları serbest (keşif modunun amacı).
    const readArgs: Record<string, Record<string, unknown>> = {
      read_file: { path: 'a.ts' },
      list_dir: { path: '' },
      grep: { pattern: 'x' },
      glob: { pattern: '**/*.ts' },
    };
    for (const [name, args] of Object.entries(readArgs)) {
      const d = decideTool(name, args, 'auto-read');
      expect(d.allowed, name).toBe(true);
      expect(d.autoApproved, name).toBe(true);
    }
    // Diğer modlar etkilenmez.
    expect(decideTool('write_file', { path: 'a.ts', content: 'x' }, 'manual').autoApproved).toBe(
      false,
    );
    expect(decideTool('write_file', { path: 'a.ts', content: 'x' }, 'auto-edit').autoApproved).toBe(
      true,
    );
    expect(decideTool('exec', { cmd: 'ls' }, 'auto-edit').autoApproved).toBe(false);
  });

  it('Faz 8 L3: ek tablo tehlikeli kuralları gevşetmez (rm)', () => {
    const extra = parseCustomAllowList(['rm -rf']);
    // parseCustomLine 'rm' satırlarını eler → tabloya hiç girmez.
    expect(Object.keys(extra)).toHaveLength(0);
    expect(isExecAllowed('rm', ['-rf', 'x'], extra)).toBe(false);
  });

  it('exec_readonly: güvenli inceleme komutları onaysız', () => {
    expect(isReadOnlyExec('ls', [])).toBe(true);
    expect(isReadOnlyExec('git', ['status'])).toBe(true);
    expect(isReadOnlyExec('git', ['log', '--oneline'])).toBe(true);
    expect(isReadOnlyExec('git', ['diff'])).toBe(true);
    expect(isReadOnlyExec('rg', ['foo', 'src'])).toBe(true);
    for (const args of [
      { cmd: 'ls', args: [] },
      { cmd: 'git', args: ['status'] },
      { cmd: 'git', args: ['log', '--oneline', '-5'] },
    ]) {
      const d = decideTool('exec_readonly', args, 'manual');
      expect(d.allowed).toBe(true);
      expect(d.autoApproved).toBe(true);
    }
  });

  it('exec_readonly: yan etkili allowlist komutları onay ister', () => {
    for (const args of [
      { cmd: 'npm', args: ['test'] },
      { cmd: 'npm', args: ['run', 'build'] },
      { cmd: 'git', args: ['add', '.'] },
      { cmd: 'mkdir', args: ['tmp'] },
    ]) {
      const d = decideTool('exec_readonly', args, 'manual');
      expect(d.allowed, JSON.stringify(args)).toBe(true);
      expect(d.autoApproved, JSON.stringify(args)).toBe(false);
    }
    // auto-read onay modu bu komutları hiç çalıştırmaz.
    expect(decideTool('exec_readonly', { cmd: 'npm', args: ['test'] }, 'auto-read').allowed).toBe(
      false,
    );
  });

  it('exec_readonly: `full-access` kademesi allowlist dışı komutu da onaysız geçirir', () => {
    const d = decideTool(
      'exec_readonly',
      { cmd: 'curl', args: ['x'] },
      'manual',
      {},
      'full-access',
    );
    expect(d).toEqual({ allowed: true, autoApproved: true });
    // Sert kilitler kademeden bağımsız: kaçış bayrağı `full-access`te de reddedilir.
    const bad = decideTool(
      'exec_readonly',
      { cmd: 'find', args: ['.', '-delete'] },
      'manual',
      {},
      'full-access',
    );
    expect(bad.allowed).toBe(false);
  });

  it('exec_readonly: allowlist dışı ve kaçış bayrakları reddedilir', () => {
    // Allowlist dışı komut.
    const unknown = decideTool('exec_readonly', { cmd: 'curl', args: ['x'] }, 'manual');
    expect(unknown.allowed).toBe(false);
    // Onayla bile geçmemesi gereken bayraklar.
    for (const args of [
      { cmd: 'git', args: ['diff', '--no-index', '/etc/passwd', 'x'] },
      { cmd: 'git', args: ['log', '--output=/tmp/x'] },
      { cmd: 'find', args: ['.', '-delete'] },
      { cmd: 'rg', args: ['--pre', 'sh', 'x'] },
    ]) {
      const d = decideTool('exec_readonly', args, 'auto-edit');
      expect(d.allowed, JSON.stringify(args)).toBe(false);
    }
  });
});
