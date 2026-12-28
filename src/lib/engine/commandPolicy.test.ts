import { describe, expect, it } from 'vitest';
import {
  COMMAND_POLICIES,
  COMMAND_TOOL_NAMES,
  DEFAULT_COMMAND_POLICY,
  commandPolicyBlocksTool,
  commandPolicyDescKey,
  commandPolicyGate,
  commandPolicyLabelKey,
  commandPolicyLockReason,
  commandPolicyRank,
  isCommandPolicyLoosening,
  isCommandTool,
  isValidCommandPolicy,
  normalizeCommandPolicy,
  parseCommandPolicyArg,
} from './commandPolicy';
import { decideTool } from './policy';
import { makeT, setLocale } from '../i18n/core';
import { LOCALES } from '../i18n/types';

describe('normalizeCommandPolicy — kalıcı kayıt doğrulaması', () => {
  it('geçerli kademeler aynen döner', () => {
    for (const p of COMMAND_POLICIES) {
      expect(normalizeCommandPolicy(p)).toBe(p);
    }
  });

  it('boşluk/büyük-küçük harf toleransı', () => {
    expect(normalizeCommandPolicy(' ASK ')).toBe('ask');
    expect(normalizeCommandPolicy('ReadOnly')).toBe('readonly');
    expect(normalizeCommandPolicy('AUTO-ALLOWLIST')).toBe('auto-allowlist');
  });

  it('bilinmeyen/eski değer güvenli varsayılana düşer', () => {
    expect(normalizeCommandPolicy(undefined)).toBe(DEFAULT_COMMAND_POLICY);
    expect(normalizeCommandPolicy(null)).toBe('ask');
    expect(normalizeCommandPolicy('')).toBe('ask');
    expect(normalizeCommandPolicy('auto-edit')).toBe('ask');
    expect(normalizeCommandPolicy(42)).toBe('ask');
    expect(normalizeCommandPolicy({})).toBe('ask');
  });

  it('fallback verilebilir', () => {
    expect(normalizeCommandPolicy('yok', 'off')).toBe('off');
  });

  it('isValidCommandPolicy dar tip koruması', () => {
    expect(isValidCommandPolicy('off')).toBe(true);
    expect(isValidCommandPolicy('ask')).toBe(true);
    expect(isValidCommandPolicy('manual')).toBe(false);
    expect(isValidCommandPolicy('auto')).toBe(false);
  });
});

describe('isCommandTool / commandPolicyBlocksTool', () => {
  it('yalnız exec ikilisi komut aracıdır', () => {
    for (const name of COMMAND_TOOL_NAMES) expect(isCommandTool(name)).toBe(true);
    expect(isCommandTool('read_file')).toBe(false);
    expect(isCommandTool('write_file')).toBe(false);
    expect(isCommandTool(undefined)).toBe(false);
    expect(isCommandTool(42)).toBe(false);
  });

  it('off her iki komut aracını kapatır', () => {
    expect(commandPolicyBlocksTool('off', 'exec')).toBe(true);
    expect(commandPolicyBlocksTool('off', 'exec_readonly')).toBe(true);
  });

  it("readonly yalnız exec'i kapatır (inceleme açık kalır)", () => {
    expect(commandPolicyBlocksTool('readonly', 'exec')).toBe(true);
    expect(commandPolicyBlocksTool('readonly', 'exec_readonly')).toBe(false);
  });

  it('ask / auto-allowlist / full-access hiçbir aracı yasaklamaz', () => {
    for (const p of ['ask', 'auto-allowlist', 'full-access'] as const) {
      expect(commandPolicyBlocksTool(p, 'exec')).toBe(false);
      expect(commandPolicyBlocksTool(p, 'exec_readonly')).toBe(false);
    }
  });

  it('komut aracı olmayan adlara dokunmaz', () => {
    for (const p of COMMAND_POLICIES) {
      expect(commandPolicyBlocksTool(p, 'read_file')).toBe(false);
      expect(commandPolicyBlocksTool(p, 'write_file')).toBe(false);
    }
  });
});

describe('commandPolicyGate — 4×araç matrisi', () => {
  const listed = { listed: true, safeInspect: false };
  const unlisted = { listed: false, safeInspect: false };
  const safe = { listed: true, safeInspect: true };

  it('off → exec ve exec_readonly kesin ret (kod command_policy_off)', () => {
    for (const tool of ['exec', 'exec_readonly']) {
      for (const input of [listed, unlisted, safe]) {
        const r = commandPolicyGate('off', tool, input);
        expect(r.allow).toBe(false);
        if (!r.allow) expect(r.code).toBe('command_policy_off');
      }
    }
  });

  it('readonly → exec ret, guvenli inceleme onaysiz', () => {
    const blocked = commandPolicyGate('readonly', 'exec', listed);
    expect(blocked.allow).toBe(false);
    if (!blocked.allow) expect(blocked.code).toBe('command_policy_readonly');

    const safeOk = commandPolicyGate('readonly', 'exec_readonly', safe);
    expect(safeOk).toEqual({ allow: true, autoApproved: true, unlisted: false });
  });

  it('readonly → yan etkili allowlist komutu exec_readonly icinde de kapali', () => {
    const r = commandPolicyGate('readonly', 'exec_readonly', listed);
    expect(r.allow).toBe(false);
    if (!r.allow) expect(r.code).toBe('command_policy_readonly');
  });

  it('readonly → allowlist disi exec_readonly de kapali', () => {
    const r = commandPolicyGate('readonly', 'exec_readonly', unlisted);
    expect(r.allow).toBe(false);
    if (!r.allow) expect(r.code).toBe('command_policy_readonly');
  });

  it('ask → exec onayli, allowlist disi unlisted', () => {
    expect(commandPolicyGate('ask', 'exec', listed)).toEqual({
      allow: true,
      autoApproved: false,
      unlisted: false,
    });
    expect(commandPolicyGate('ask', 'exec', unlisted)).toEqual({
      allow: true,
      autoApproved: false,
      unlisted: true,
    });
  });

  it('ask → exec_readonly: guvenli onaysiz, yan etkili onayli', () => {
    expect(commandPolicyGate('ask', 'exec_readonly', safe)).toEqual({
      allow: true,
      autoApproved: true,
      unlisted: false,
    });
    expect(commandPolicyGate('ask', 'exec_readonly', listed)).toEqual({
      allow: true,
      autoApproved: false,
      unlisted: false,
    });
  });

  it('auto-allowlist → allowlist ici exec onaysiz', () => {
    expect(commandPolicyGate('auto-allowlist', 'exec', listed)).toEqual({
      allow: true,
      autoApproved: true,
      unlisted: false,
    });
  });

  it('auto-allowlist → allowlist disi exec yine onay kartina duser', () => {
    expect(commandPolicyGate('auto-allowlist', 'exec', unlisted)).toEqual({
      allow: true,
      autoApproved: false,
      unlisted: true,
    });
  });

  it('full-access → exec her komutta onaysiz (allowlist aranmaz, unlisted isaretlenmez)', () => {
    for (const input of [listed, unlisted, safe]) {
      expect(commandPolicyGate('full-access', 'exec', input)).toEqual({
        allow: true,
        autoApproved: true,
        unlisted: false,
      });
    }
  });

  it('full-access → exec_readonly de onaysiz (tümüne izin ver her iki komut araci)', () => {
    for (const input of [listed, unlisted, safe]) {
      expect(commandPolicyGate('full-access', 'exec_readonly', input)).toEqual({
        allow: true,
        autoApproved: true,
        unlisted: false,
      });
    }
  });

  it('komut aracı olmayan ad kademeden etkilenmez', () => {
    for (const p of COMMAND_POLICIES) {
      expect(commandPolicyGate(p, 'read_file', { listed: false, safeInspect: false })).toEqual({
        allow: true,
        autoApproved: false,
        unlisted: false,
      });
    }
  });

  it('red gerekcesi bos degil', () => {
    for (const p of ['off', 'readonly'] as const) {
      const r = commandPolicyGate(p, 'exec', listed);
      if (!r.allow) expect(r.reason.trim().length).toBeGreaterThan(0);
    }
  });
});

describe('commandPolicyLabelKey — her kademenin etiketi var', () => {
  it('tanımlı anahtar döner', () => {
    const keys = COMMAND_POLICIES.map((p) => commandPolicyLabelKey(p));
    expect(new Set(keys).size).toBe(COMMAND_POLICIES.length);
    for (const k of keys) expect(k).toMatch(/^policy\.commandPolicy\./);
  });
});

describe('commandPolicyDescKey — her kademenin açıklaması var', () => {
  it('tanımlı anahtar döner', () => {
    const keys = COMMAND_POLICIES.map((p) => commandPolicyDescKey(p));
    expect(new Set(keys).size).toBe(COMMAND_POLICIES.length);
    for (const k of keys) expect(k).toMatch(/^policy\.commandPolicyDesc\./);
  });
});

describe('commandPolicyRank / isCommandPolicyLoosening — UI gevşetme onayı', () => {
  it('sıra dar → geniş', () => {
    expect(COMMAND_POLICIES.map(commandPolicyRank)).toEqual([0, 1, 2, 3, 4]);
    expect(commandPolicyRank('off')).toBeLessThan(commandPolicyRank('readonly'));
    expect(commandPolicyRank('readonly')).toBeLessThan(commandPolicyRank('ask'));
    expect(commandPolicyRank('ask')).toBeLessThan(commandPolicyRank('auto-allowlist'));
    expect(commandPolicyRank('auto-allowlist')).toBeLessThan(commandPolicyRank('full-access'));
  });

  it('genişe geçiş gevşetmedir', () => {
    expect(isCommandPolicyLoosening('off', 'readonly')).toBe(true);
    expect(isCommandPolicyLoosening('off', 'ask')).toBe(true);
    expect(isCommandPolicyLoosening('readonly', 'auto-allowlist')).toBe(true);
    expect(isCommandPolicyLoosening('ask', 'auto-allowlist')).toBe(true);
    // `full-access` en geniş kademe: her kademeden ona geçiş gevşetmedir.
    for (const p of COMMAND_POLICIES) {
      if (p === 'full-access') continue;
      expect(isCommandPolicyLoosening(p, 'full-access')).toBe(true);
    }
  });

  it('dara geçiş gevşetme DEĞİLDİR (onay istenmez)', () => {
    expect(isCommandPolicyLoosening('auto-allowlist', 'ask')).toBe(false);
    expect(isCommandPolicyLoosening('ask', 'off')).toBe(false);
    expect(isCommandPolicyLoosening('readonly', 'off')).toBe(false);
  });

  it('aynı kademeye geçiş gevşetme değil', () => {
    for (const p of COMMAND_POLICIES) expect(isCommandPolicyLoosening(p, p)).toBe(false);
  });
});

describe('parseCommandPolicyArg — /permissions argümanı', () => {
  it('boş argüman mevcut kademeyi gösterir', () => {
    expect(parseCommandPolicyArg('')).toEqual({ kind: 'show' });
    expect(parseCommandPolicyArg('   ')).toEqual({ kind: 'show' });
  });

  it('beş kademenin kısa adı ve uzun adı geçerli', () => {
    expect(parseCommandPolicyArg('off')).toEqual({ kind: 'set', policy: 'off' });
    expect(parseCommandPolicyArg('readonly')).toEqual({ kind: 'set', policy: 'readonly' });
    expect(parseCommandPolicyArg('ask')).toEqual({ kind: 'set', policy: 'ask' });
    expect(parseCommandPolicyArg('auto')).toEqual({ kind: 'set', policy: 'auto-allowlist' });
    expect(parseCommandPolicyArg('auto-allowlist')).toEqual({
      kind: 'set',
      policy: 'auto-allowlist',
    });
    expect(parseCommandPolicyArg('full')).toEqual({ kind: 'set', policy: 'full-access' });
    expect(parseCommandPolicyArg('full-access')).toEqual({ kind: 'set', policy: 'full-access' });
  });

  it('eşanlamlılar ve büyük harf/boşluk toleransı', () => {
    expect(parseCommandPolicyArg('  OFF  ')).toEqual({ kind: 'set', policy: 'off' });
    expect(parseCommandPolicyArg('none')).toEqual({ kind: 'set', policy: 'off' });
    expect(parseCommandPolicyArg('read-only')).toEqual({ kind: 'set', policy: 'readonly' });
    expect(parseCommandPolicyArg('default')).toEqual({ kind: 'set', policy: 'ask' });
    expect(parseCommandPolicyArg('AUTO')).toEqual({ kind: 'set', policy: 'auto-allowlist' });
    // `full-access` eşanlamlıları: "tümüne izin ver".
    expect(parseCommandPolicyArg('ALL')).toEqual({ kind: 'set', policy: 'full-access' });
    expect(parseCommandPolicyArg('yolo')).toEqual({ kind: 'set', policy: 'full-access' });
    expect(parseCommandPolicyArg('FULL-ACCESS')).toEqual({ kind: 'set', policy: 'full-access' });
  });

  it('bilinmeyen giriş invalid döner (normalize EDİLMEZ → kademe sessizce değişmez)', () => {
    expect(parseCommandPolicyArg('turbo')).toEqual({ kind: 'invalid' });
    expect(parseCommandPolicyArg('manual')).toEqual({ kind: 'invalid' });
    expect(parseCommandPolicyArg('1')).toEqual({ kind: 'invalid' });
  });

  it('her geçerli kademe gidiş-dönüş sessizce normalize edilebilir', () => {
    for (const p of COMMAND_POLICIES) {
      const parsed = parseCommandPolicyArg(p);
      expect(parsed).toEqual({ kind: 'set', policy: p });
      if (parsed.kind === 'set') expect(normalizeCommandPolicy(parsed.policy)).toBe(p);
    }
  });
});

describe('kademe etiketleri 5 dilde çevrilir', () => {
  it('label ve desc anahtarları hiçbir dilde ham anahtar olarak dönmez', () => {
    for (const locale of LOCALES) {
      const tr = makeT(locale);
      for (const p of COMMAND_POLICIES) {
        for (const key of [commandPolicyLabelKey(p), commandPolicyDescKey(p)]) {
          const text = tr(key);
          expect(text, `${locale}:${key}`).not.toBe(key);
          expect(text.trim().length, `${locale}:${key}`).toBeGreaterThan(0);
        }
      }
    }
  });

  it('kilit gerekçesi `off` durumunda dilden bağımsız boş değildir', () => {
    for (const locale of LOCALES) {
      setLocale(locale);
      try {
        expect(commandPolicyLockReason('off', 'exec')?.trim().length ?? 0).toBeGreaterThan(0);
      } finally {
        setLocale('tr');
      }
    }
  });
});

describe('commandPolicyLockReason — onay kartındaki kilit gerekçesi', () => {
  it('off iki komut aracını da kilitler', () => {
    for (const tool of ['exec', 'exec_readonly']) {
      expect(commandPolicyLockReason('off', tool)).toBeTruthy();
    }
  });

  it('readonly yalnız exec çağrısını kilitler', () => {
    expect(commandPolicyLockReason('readonly', 'exec')).toBeTruthy();
    expect(commandPolicyLockReason('readonly', 'exec_readonly')).toBeNull();
  });

  it('ask / auto-allowlist / full-access hiçbir kartı kilitlemez', () => {
    for (const p of ['ask', 'auto-allowlist', 'full-access'] as const) {
      expect(commandPolicyLockReason(p, 'exec')).toBeNull();
      expect(commandPolicyLockReason(p, 'exec_readonly')).toBeNull();
    }
  });

  it('komut aracı olmayan çağrılar asla kilitlenmez', () => {
    for (const p of COMMAND_POLICIES) {
      expect(commandPolicyLockReason(p, 'write_file')).toBeNull();
      expect(commandPolicyLockReason(p, 'read_file')).toBeNull();
    }
  });
});

describe('decideTool — kademe entegrasyonu (varsayılan degismedi)', () => {
  it('varsayilan kademe ask = bugunku davranis', () => {
    const d = decideTool('exec', { cmd: 'npm', args: ['test'] }, 'manual');
    expect(d).toEqual({ allowed: true, autoApproved: false });
  });

  it("off kademesi allowlist ici exec'i reddeder (onay istenmez)", () => {
    const d = decideTool('exec', { cmd: 'npm', args: ['test'] }, 'manual', {}, 'off');
    expect(d.allowed).toBe(false);
    expect(d.code).toBe('command_policy_off');
  });

  it('off kademesi guvenli incelemeyi de reddeder', () => {
    const d = decideTool('exec_readonly', { cmd: 'ls', args: [] }, 'manual', {}, 'off');
    expect(d.allowed).toBe(false);
    expect(d.code).toBe('command_policy_off');
  });

  it('readonly kademesi exec reddeder, guvenli exec_readonly gecer', () => {
    expect(decideTool('exec', { cmd: 'ls', args: [] }, 'manual', {}, 'readonly').allowed).toBe(
      false,
    );
    const d = decideTool('exec_readonly', { cmd: 'ls', args: [] }, 'manual', {}, 'readonly');
    expect(d).toEqual({ allowed: true, autoApproved: true });
  });

  it('auto-allowlist allowlist ici exec onaysiz gecer', () => {
    const d = decideTool('exec', { cmd: 'ls', args: [] }, 'manual', {}, 'auto-allowlist');
    expect(d).toEqual({ allowed: true, autoApproved: true });
  });

  it('kademe sert kilidi ASLA acmaz: rm -rf her kademede reddedilir', () => {
    for (const p of COMMAND_POLICIES) {
      const d = decideTool('exec', { cmd: 'rm', args: ['-rf', '/'] }, 'manual', {}, p);
      expect(d.allowed).toBe(false);
    }
  });

  it('kademe sert kilidi acmaz: find -exec her kademede reddedilir', () => {
    for (const p of COMMAND_POLICIES) {
      const d = decideTool(
        'exec',
        { cmd: 'find', args: ['.', '-exec', 'rm', '{}', ';'] },
        'manual',
        {},
        p,
      );
      expect(d.allowed).toBe(false);
    }
  });

  it('kademe jail i acmaz: ../ kacisli dosya argumani her kademede reddedilir', () => {
    for (const p of COMMAND_POLICIES) {
      const d = decideTool('exec', { cmd: 'cat', args: ['../etc/passwd'] }, 'manual', {}, p);
      expect(d.allowed).toBe(false);
    }
  });

  it('kademe allowlist disi komutu auto-allowlist de bile otomatik onaylamaz', () => {
    const d = decideTool('exec', { cmd: 'sudo', args: [] }, 'manual', {}, 'auto-allowlist');
    expect(d).toEqual({ allowed: true, autoApproved: false, unlisted: true });
  });

  it('full-access allowlist ici ve disi exec i onaysiz gecirir', () => {
    // Allowlist içi (ls) ve allowlist dışı (sudo) artık aynı: onay sorulmaz.
    expect(decideTool('exec', { cmd: 'ls', args: [] }, 'manual', {}, 'full-access')).toEqual({
      allowed: true,
      autoApproved: true,
    });
    expect(decideTool('exec', { cmd: 'sudo', args: [] }, 'manual', {}, 'full-access')).toEqual({
      allowed: true,
      autoApproved: true,
    });
  });

  it('full-access sert kilitleri ACMAZ: rm -rf / reddedilir', () => {
    const d = decideTool('exec', { cmd: 'rm', args: ['-rf', '/'] }, 'manual', {}, 'full-access');
    expect(d.allowed).toBe(false);
  });

  it('full-access komut-calistiran flagleri ACMAZ: find -exec reddedilir', () => {
    const d = decideTool(
      'exec',
      { cmd: 'find', args: ['.', '-exec', 'rm', '{}', ';'] },
      'manual',
      {},
      'full-access',
    );
    expect(d.allowed).toBe(false);
  });

  it('full-access jail i ACMAZ: ../ kacisli dosya argumani reddedilir', () => {
    const d = decideTool(
      'exec',
      { cmd: 'cat', args: ['../etc/passwd'] },
      'manual',
      {},
      'full-access',
    );
    expect(d.allowed).toBe(false);
  });

  it('full-access manual modda yazma araclari ve delegate onaysiz gecer', () => {
    for (const name of ['write_file', 'edit_file', 'propose_patch', 'create_snapshot']) {
      expect(decideTool(name, { path: 'a.ts' }, 'manual', {}, 'full-access')).toMatchObject({
        allowed: true,
        autoApproved: true,
      });
    }
    const args = { tasks: [{ agent: 'w1', task: 'yaz' }] };
    expect(decideTool('delegate', args, 'manual', {}, 'full-access')).toMatchObject({
      allowed: true,
      autoApproved: true,
    });
  });

  it('full-access auto-read (salt-okunur) modda komut ve yazma calistirmaz', () => {
    const d = decideTool('exec', { cmd: 'ls', args: [] }, 'auto-read', {}, 'full-access');
    expect(d.allowed).toBe(false);
    expect(decideTool('write_file', { path: 'a.ts' }, 'auto-read', {}, 'full-access').allowed).toBe(
      false,
    );
  });
});
