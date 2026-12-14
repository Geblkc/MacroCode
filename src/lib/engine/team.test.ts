import { describe, expect, it } from 'vitest';
import type { AgentProfile, TeamSpec } from '../../types';
import {
  MAX_DELEGATE_TASKS,
  MAX_TEAM_PROFILES,
  buildWorkerSystemPrompt,
  clearActiveTaskFileScopes,
  executeDelegation,
  getActiveTaskFileScopes,
  registerTaskFileScopes,
  formatDelegationReport,
  normalizeTeamSpec,
  parseDelegateTasks,
  runDelegation,
  taskFileSet,
  tasksConflict,
  teamRosterPrompt,
  workerBlockedTools,
  workerProfiles,
  verifierProfile,
  workerScopePrompt,
  workerApprovalNotice,
  workerToolsMode,
  workerApprovalMode,
  workerEffectiveMode,
  workerWriteAllowed,
  type TeamDeps,
} from './team';
import { getModePrompt } from './agentModes';

const profile = (over: Partial<AgentProfile> = {}): AgentProfile => ({
  id: 'reviewer',
  name: 'Reviewer',
  provider: 'anthropic',
  model: 'claude-opus-5-5',
  mode: 'ask',
  ...over,
});

const team = (...profiles: AgentProfile[]): TeamSpec => ({ profiles });

describe('normalizeTeamSpec — güvenli profil süzme', () => {
  it('geçersiz/eksik profilleri atar', () => {
    const raw = {
      profiles: [
        { id: 'ok', name: 'OK', provider: 'openai', model: 'gpt-5' },
        { id: '', name: 'x', provider: 'openai', model: 'gpt-5' },
        { id: 'nomodel', name: 'x', provider: 'openai', model: '' },
        { id: 'badprov', name: 'x', provider: 'nope', model: 'm' },
        null,
      ],
    } as unknown as TeamSpec;
    const clean = normalizeTeamSpec(raw);
    expect(clean?.profiles.map((p) => p.id)).toEqual(['ok']);
  });

  it('kimlikleri tekilleştirir, adı kimlikten türetir', () => {
    const clean = normalizeTeamSpec(
      team(profile({ id: 'Reviewer' }), profile({ id: 'reviewer', name: '' })),
    );
    expect(clean?.profiles).toHaveLength(1);
    expect(clean?.profiles[0].id).toBe('reviewer');
    expect(clean?.profiles[0].name).toBe('Reviewer');
  });

  it('yazma izni yokken build modu salt-okunura düşer (Faz 1)', () => {
    const clean = normalizeTeamSpec(
      team(profile({ mode: 'build' as unknown as AgentProfile['mode'] })),
    );
    expect(clean?.profiles[0].mode).toBe('ask');
  });

  it('Faz 2: write:true profili build modunda ve write etiketiyle kalır', () => {
    const clean = normalizeTeamSpec(team(profile({ write: true })));
    expect(clean?.profiles[0].mode).toBe('build');
    expect(clean?.profiles[0].write).toBe(true);
  });

  it('Faz 2: write:true + plan modu da build olur (yazma yetkisi modu getirir)', () => {
    const clean = normalizeTeamSpec(team(profile({ mode: 'plan', write: true })));
    expect(clean?.profiles[0].mode).toBe('build');
    expect(clean?.profiles[0].write).toBe(true);
  });

  it('Faz 2: write:false profilde build moduna yükseltilmez', () => {
    const clean = normalizeTeamSpec(team(profile({ mode: 'build', write: false })));
    expect(clean?.profiles[0].mode).toBe('ask');
    expect(clean?.profiles[0].write).toBeUndefined();
  });

  it('azami profil sayısını uygular ve boş takımı undefined yapar', () => {
    const many = Array.from({ length: MAX_TEAM_PROFILES + 3 }, (_, i) => profile({ id: `a${i}` }));
    expect(normalizeTeamSpec(team(...many))?.profiles).toHaveLength(MAX_TEAM_PROFILES);
    expect(normalizeTeamSpec(team())).toBeUndefined();
    expect(normalizeTeamSpec(undefined)).toBeUndefined();
    expect(workerProfiles(undefined)).toEqual([]);
  });
});

describe('parseDelegateTasks — argüman doğrulama', () => {
  const profiles = [profile(), profile({ id: 'writer', name: 'Writer' })];
  it('geçerli görevleri döndürür', () => {
    const { tasks, errors } = parseDelegateTasks(
      {
        tasks: [
          { agent: 'Reviewer', task: ' inspect auth ' },
          { agent: 'writer', task: 'summarize' },
        ],
      },
      profiles,
    );
    expect(errors).toEqual([]);
    expect(tasks).toEqual([
      { agentId: 'reviewer', task: 'inspect auth' },
      { agentId: 'writer', task: 'summarize' },
    ]);
  });

  it('bilinmeyen ajanı ve boş görevi raporlar, geçerli olanı korur', () => {
    const { tasks, errors } = parseDelegateTasks(
      {
        tasks: [
          { agent: 'ghost', task: 'x' },
          { agent: 'reviewer', task: '   ' },
          { agent: 'reviewer', task: 'ok' },
        ],
      },
      profiles,
    );
    expect(tasks).toHaveLength(1);
    expect(errors.join('\n')).toContain('ghost');
    expect(errors.join('\n')).toContain('empty');
  });

  it('aynı görevi tekilleştirir, fazla görevi kırpar', () => {
    const tasksRaw = Array.from({ length: MAX_DELEGATE_TASKS + 2 }, (_, i) => ({
      agent: 'reviewer',
      task: `t${i}`,
    }));
    const { tasks, errors } = parseDelegateTasks(
      { tasks: [...tasksRaw, { agent: 'reviewer', task: 't0' }] },
      profiles,
    );
    expect(tasks).toHaveLength(MAX_DELEGATE_TASKS);
    expect(errors.join('\n')).toContain('at most');
  });

  it('boş/geçersiz liste hata verir', () => {
    expect(parseDelegateTasks({ tasks: [] }, profiles).tasks).toEqual([]);
    expect(parseDelegateTasks({}, profiles).errors[0]).toContain('non-empty');
  });
});

describe('runDelegation — paralel koşum', () => {
  const profiles = [profile(), profile({ id: 'writer', name: 'Writer' })];

  it('tüm görevleri paralel çalıştırır (sıralı toplam süreden kısa)', async () => {
    let running = 0;
    let peak = 0;
    const deps: TeamDeps = {
      profiles,
      runWorker: async ({ task }) => {
        running++;
        peak = Math.max(peak, running);
        await new Promise((r) => setTimeout(r, 10));
        running--;
        return { text: `done:${task}`, steps: 1 };
      },
    };
    const out = await runDelegation(
      [
        { agentId: 'reviewer', task: 'a' },
        { agentId: 'writer', task: 'b' },
      ],
      deps,
      [],
    );
    expect(peak).toBe(2);
    expect(out.map((o) => o.text)).toEqual(['done:a', 'done:b']);
    expect(out.every((o) => o.ok)).toBe(true);
  });

  it('bir worker hata verse bile diğerleri tamamlanır', async () => {
    const deps: TeamDeps = {
      profiles,
      runWorker: async ({ profile: p, task }) => {
        if (p.id === 'writer') throw new Error('boom');
        return { text: task, steps: 2 };
      },
    };
    const out = await runDelegation(
      [
        { agentId: 'reviewer', task: 'ok' },
        { agentId: 'writer', task: 'fail' },
        { agentId: 'ghost', task: 'x' },
      ],
      deps,
      [],
    );
    expect(out[0].ok).toBe(true);
    expect(out[1].ok).toBe(false);
    expect(out[1].text).toContain('boom');
    expect(out[2].ok).toBe(false);
    expect(out[2].text).toContain('unknown');
  });

  it('iptal edilmiş sinyalde worker başlatmaz', async () => {
    let calls = 0;
    const ctrl = new AbortController();
    ctrl.abort();
    const deps: TeamDeps = {
      profiles,
      runWorker: async () => {
        calls++;
        return { text: '', steps: 0 };
      },
    };
    const out = await runDelegation([{ agentId: 'reviewer', task: 'x' }], deps, [], ctrl.signal);
    expect(calls).toBe(0);
    expect(out[0].ok).toBe(false);
  });
});

describe('formatDelegationReport / executeDelegation', () => {
  it('rapor ajan etiketi, durum ve uyarıları taşır', () => {
    const text = formatDelegationReport([
      {
        task: { agentId: 'reviewer', task: 'inspect' },
        profile: profile(),
        ok: true,
        text: 'findings',
        steps: 3,
      },
    ]);
    expect(text).toContain('[delegation report]');
    expect(text).toContain('Reviewer');
    expect(text).toContain('ok');
    expect(text).toContain('3 step');
    expect(text).toContain('findings');
  });

  it('takım yoksa açıklayıcı rapor döner', async () => {
    const text = await executeDelegation(
      { profiles: [], runWorker: async () => ({ text: '', steps: 0 }) },
      { tasks: [{ agent: 'x', task: 'y' }] },
      [],
    );
    expect(text).toContain('no teammates');
  });

  it('uçtan uca: doğrular, koşar ve raporu biçimlendirir', async () => {
    const deps: TeamDeps = {
      profiles: [profile()],
      runWorker: async ({ task }) => ({ text: `report:${task}`, steps: 1 }),
    };
    const text = await executeDelegation(
      deps,
      { tasks: [{ agent: 'reviewer', task: 'look' }] },
      [],
    );
    expect(text).toContain('report:look');
  });
});

describe('prompt üretimi', () => {
  it('roster boş takımda boş dizedir', () => {
    expect(teamRosterPrompt([])).toBe('');
  });

  it('roster ajan kimliği ve modelini listeler', () => {
    const prompt = teamRosterPrompt([profile()]);
    expect(prompt).toContain('[TEAM]');
    expect(prompt).toContain('reviewer');
    expect(prompt).toContain('anthropic/claude-opus-5-5');
    // Salt-okunur takımda eski güvence korunur.
    expect(prompt).toContain('read-only');
  });

  it('Faz 2: yazabilen worker rosterda işaretlenir', () => {
    const prompt = teamRosterPrompt([profile({ write: true })]);
    expect(prompt).toContain('CAN WRITE');
    expect(prompt).toContain('workspace lock');
  });

  it('worker prompt mod bloğunu taşımaz', () => {
    const p = buildWorkerSystemPrompt(
      profile({ systemPrompt: 'Be terse.' }),
      ['base instructions', getModePrompt('build')].join('\n'),
    );
    expect(p).toContain('[SUBAGENT: READ-ONLY]');
    expect(p).not.toContain('[AGENT MODE:');
    expect(p).toContain('base instructions');
    expect(p).toContain('Be terse.');
  });

  it('Faz 2: yazabilen worker build talimatı ve kilit uyarısı alır', () => {
    const p = buildWorkerSystemPrompt(
      profile({ write: true, mode: 'build' }),
      ['base instructions', getModePrompt('build')].join('\n'),
    );
    expect(p).toContain('[WRITE WORKER]');
    expect(p).toContain('workspace lock');
    expect(p).toContain('base instructions');
    // Okuma worker'ının "yazamazsın" bloğu geçerli olmayan yetkiyi iddia etmemeli.
    expect(p).not.toContain('[SUBAGENT: READ-ONLY]');
  });

  it('Faz 2: okuma worker yazma araçlarını kullanamaz', () => {
    const blocked = workerBlockedTools(false);
    expect(blocked).toContain('write_file');
    expect(blocked).toContain('exec');
    expect(blocked).toContain('delegate');
    expect(blocked).toContain('subagent');
  });

  it('Faz 2: yazabilen worker yazma araçlarını alır, özyineleme kapalı', () => {
    const blocked = workerBlockedTools(true);
    expect(blocked).not.toContain('write_file');
    // Özyineleme + dış yan etki kapalı.
    expect(blocked).toEqual(expect.arrayContaining(['delegate', 'subagent', 'mcp:*']));
    expect(workerToolsMode(profile({ write: true }))).toBe('build');
    expect(workerToolsMode(profile())).toBe('ask');
  });

  it('B1: exec yazabilen worker’da da kapalı (onay isteyemez)', () => {
    // Daraltma kararı: exec hiçbir modda otomatik onaylanmaz → worker'da yasak.
    expect(workerBlockedTools(true)).toContain('exec');
    // Salt-okunur worker'da zaten `SUBAGENT_BLOCKED_TOOLS` içinde.
    expect(workerBlockedTools(false)).toContain('exec');
  });

  it('B1: workerApprovalNotice kim + araç + ne yapmalı bilgisini taşır', () => {
    const notice = workerApprovalNotice('Reviewer', ['create_snapshot']);
    expect(notice).toContain('Reviewer');
    expect(notice).toContain('create_snapshot');
    expect(notice).toContain('coordinator');
    // Araç listesi verilmezse yine anlaşılır metin.
    expect(workerApprovalNotice('R')).toContain('a tool call');
  });
});

describe('manuel mod — yazma izni onay moduna göre çözülür', () => {
  const writable = profile({ id: 'w', name: 'W', write: true, mode: 'build' });

  it('workerWriteAllowed: manual ve auto-edit açık, auto-read kapalı', () => {
    expect(workerWriteAllowed(writable, 'manual')).toBe(true);
    expect(workerWriteAllowed(writable, 'auto-edit')).toBe(true);
    // auto-read = salt-okunur keşif modu: hiçbir ajan yazamaz.
    expect(workerWriteAllowed(writable, 'auto-read')).toBe(false);
  });

  it('workerWriteAllowed: yazma izni olmayan ve verifier profiller kapalı', () => {
    expect(workerWriteAllowed(profile(), 'auto-edit')).toBe(false);
    const verifier = { ...writable, role: 'verifier' as const };
    expect(workerWriteAllowed(verifier, 'auto-edit')).toBe(false);
    expect(workerWriteAllowed(verifier, 'manual')).toBe(false);
  });

  it('workerEffectiveMode: manual modda build korunur (delegate onayı yazma iznidir)', () => {
    expect(workerEffectiveMode(writable, 'manual')).toBe('build');
    expect(workerEffectiveMode(writable, 'auto-edit')).toBe('build');
  });

  it('workerEffectiveMode: auto-read modda yazabilen worker ask’e düşer', () => {
    // Hata değil: sessizce salt-okunur keşif yapar.
    expect(workerEffectiveMode(writable, 'auto-read')).toBe('ask');
    // Salt-okunur profiller kendi modlarını korur.
    expect(workerEffectiveMode(profile({ mode: 'plan' }), 'auto-read')).toBe('plan');
    expect(workerEffectiveMode(profile({ mode: 'plan' }), 'manual')).toBe('plan');
  });

  it('buildWorkerSystemPrompt: writable false verilince build bloğu yazılmaz', () => {
    // auto-read modunda worker "yazabilirsin" talimatı almamalı.
    const p = buildWorkerSystemPrompt(writable, 'base', ['src/a.ts'], false);
    expect(p).not.toContain('[WRITE WORKER]');
    expect(p).not.toContain('[TASK SCOPE]');
    const yes = buildWorkerSystemPrompt(writable, 'base', ['src/a.ts'], true);
    expect(yes).toContain('[WRITE WORKER]');
    expect(yes).toContain('[TASK SCOPE]');
  });

  it('workerApprovalMode: manual modda yazabilen worker auto-edit ile koşar', () => {
    // Worker onay isteyemez; delegate onay kartı kullanıcının yazma onayıdır.
    // Eskiden manual modda worker `team.writeNeedsAutoEdit`/`needs-approval`
    // ile hata veriyordu — kullanıcının gördüğü "manuel modda ajan hatası".
    expect(workerApprovalMode(writable, 'manual')).toBe('auto-edit');
    expect(workerApprovalMode(writable, 'auto-edit')).toBe('auto-edit');
    // auto-read yazmaz: mod olduğu gibi kalır (worker salt-okunur koşar).
    expect(workerApprovalMode(writable, 'auto-read')).toBe('auto-read');
  });

  it('workerApprovalMode: salt-okunur profilin modunu yükseltmez', () => {
    // Yazma izni olmayan worker manual modda onay isteyemez → mod değişmez
    // (yazma araçları zaten araç setinde yok).
    expect(workerApprovalMode(profile(), 'manual')).toBe('manual');
    expect(workerApprovalMode({ ...writable, role: 'verifier' as const }, 'manual')).toBe('manual');
  });
});

describe('A1 — görev dosya niyeti (files) ve çakışma reddi', () => {
  const writer = (id: string, over: Partial<AgentProfile> = {}) =>
    profile({ id, name: id, write: true, mode: 'build', ...over });
  const profiles = [writer('w1'), writer('w2'), profile({ id: 'reader' })];

  it('files alanını normalize eder (ters eğik çizgi, ./ öneki)', () => {
    const { tasks } = parseDelegateTasks(
      { tasks: [{ agent: 'w1', task: 'edit', files: ['./src\\a.ts', 'src/a.ts'] }] },
      profiles,
    );
    expect(tasks[0].files).toEqual(['src/a.ts']);
  });

  it('güvensiz yolları atar ve uyarı üretir, görevi düşürmez', () => {
    const { tasks, errors } = parseDelegateTasks(
      { tasks: [{ agent: 'w1', task: 'edit', files: ['../evil.ts', 'src/ok.ts'] }] },
      profiles,
    );
    expect(tasks).toHaveLength(1);
    expect(tasks[0].files).toEqual(['src/ok.ts']);
    expect(errors.join('\n')).toContain('unsafe path');
  });

  it('aynı dosyaya çıkan iki yazma görevi reddedilir', () => {
    const { tasks, errors } = parseDelegateTasks(
      {
        tasks: [
          { agent: 'w1', task: 'edit a', files: ['src/a.ts'] },
          { agent: 'w2', task: 'edit b', files: ['src/a.ts', 'src/b.ts'] },
        ],
      },
      profiles,
    );
    expect(tasks).toHaveLength(1);
    expect(tasks[0].agentId).toBe('w1');
    const msg = errors.join('\n');
    expect(msg).toContain('rejected');
    expect(msg).toContain('src/a.ts');
    expect(msg).toContain('w1');
  });

  it('farklı dosyalara çıkan yazma görevleri paralel kalır', () => {
    const { tasks, errors } = parseDelegateTasks(
      {
        tasks: [
          { agent: 'w1', task: 'edit a', files: ['src/a.ts'] },
          { agent: 'w2', task: 'edit b', files: ['src/b.ts'] },
        ],
      },
      profiles,
    );
    expect(tasks).toHaveLength(2);
    expect(errors).toHaveLength(0);
  });

  it('aynı ajanın iki görevi de çakışma sayılır', () => {
    const { tasks, errors } = parseDelegateTasks(
      {
        tasks: [
          { agent: 'w1', task: 'edit a', files: ['src/a.ts'] },
          { agent: 'w1', task: 'edit a again', files: ['src/a.ts'] },
        ],
      },
      profiles,
    );
    expect(tasks).toHaveLength(1);
    expect(errors.join('\n')).toContain('already targeted');
  });

  it('yazma görevinde files yoksa görev reddedilir (kapsam zorunlu)', () => {
    const { tasks, errors } = parseDelegateTasks(
      { tasks: [{ agent: 'w1', task: 'edit' }] },
      profiles,
    );
    expect(tasks).toHaveLength(0);
    expect(errors.join('\n')).toContain('requires `files` scope — rejected');
  });

  it('salt-okunur görevlerde files zorunlu değil ve çakışma kontrolü yok', () => {
    const { tasks, errors } = parseDelegateTasks(
      {
        tasks: [
          { agent: 'reader', task: 'inspect a', files: ['src/a.ts'] },
          { agent: 'reader', task: 'inspect b', files: ['src/a.ts'] },
        ],
      },
      profiles,
    );
    expect(tasks).toHaveLength(2);
    expect(errors).toHaveLength(0);
  });

  it('files dizi değilse yazma görevi reddedilir (geçerli kapsam yok)', () => {
    const { tasks, errors } = parseDelegateTasks(
      { tasks: [{ agent: 'w1', task: 'edit', files: 'src/a.ts' }] },
      profiles,
    );
    expect(tasks).toHaveLength(0);
    const msg = errors.join('\n');
    expect(msg).toContain('must be an array');
    expect(msg).toContain('requires `files` scope — rejected');
  });

  it('başka delegasyonun aktif yazma kapsamıyla çakışan görev reddedilir', () => {
    clearActiveTaskFileScopes();
    const release = registerTaskFileScopes(['src/a.ts']);
    try {
      const { tasks, errors } = parseDelegateTasks(
        { tasks: [{ agent: 'w1', task: 'edit', files: ['src/a.ts', 'src/z.ts'] }] },
        profiles,
      );
      expect(tasks).toHaveLength(0);
      const msg = errors.join('\n');
      expect(msg).toContain('rejected');
      expect(msg).toContain('"src/a.ts"');
      expect(msg).toContain('active write task');
    } finally {
      release();
    }
    expect(getActiveTaskFileScopes()).toEqual([]);
  });

  it('aktif kapsam bırakılınca aynı dosya yeniden görevlendirilebilir', () => {
    clearActiveTaskFileScopes();
    const release = registerTaskFileScopes(['src/a.ts']);
    release();
    release(); // idempotent
    const { tasks, errors } = parseDelegateTasks(
      { tasks: [{ agent: 'w1', task: 'edit', files: ['src/a.ts'] }] },
      profiles,
    );
    expect(tasks).toHaveLength(1);
    expect(errors).toHaveLength(0);
  });

  it('salt-okunur görev aktif yazma kapsamıyla çakışsa da parse edilir', () => {
    clearActiveTaskFileScopes();
    const release = registerTaskFileScopes(['src/a.ts']);
    try {
      const { tasks, errors } = parseDelegateTasks(
        { tasks: [{ agent: 'reader', task: 'inspect', files: ['src/a.ts'] }] },
        profiles,
      );
      expect(tasks).toHaveLength(1);
      expect(errors).toHaveLength(0);
    } finally {
      release();
    }
  });

  it('runDelegation görev süresince dosyayı aktif kapsama kaydeder', async () => {
    clearActiveTaskFileScopes();
    let during: string[] | null = null;
    const deps: TeamDeps = {
      profiles,
      runWorker: async () => {
        during = getActiveTaskFileScopes();
        return { text: 'ok', steps: 1 };
      },
    };
    await runDelegation([{ agentId: 'w1', task: 'edit', files: ['src/a.ts'] }], deps, []);
    expect(during).toEqual(['src/a.ts']);
    expect(getActiveTaskFileScopes()).toEqual([]);
  });

  it('taskFileSet / tasksConflict yardımcıları', () => {
    expect(taskFileSet({ agentId: 'a', task: 't' })).toBeNull();
    expect(taskFileSet({ agentId: 'a', task: 't', files: [] })).toBeNull();
    expect(
      tasksConflict(
        { agentId: 'a', task: 't', files: ['x.ts'] },
        { agentId: 'b', task: 'u', files: ['x.ts'] },
      ),
    ).toBe(true);
    expect(
      tasksConflict(
        { agentId: 'a', task: 't', files: ['x.ts'] },
        { agentId: 'b', task: 'u', files: ['y.ts'] },
      ),
    ).toBe(false);
    // Kapsam bilinmiyorsa çakışma varsayılmaz.
    expect(
      tasksConflict({ agentId: 'a', task: 't' }, { agentId: 'b', task: 'u', files: ['x.ts'] }),
    ).toBe(false);
  });

  it('workerScopePrompt kapsamı listeler, boşsa boş dizedir', () => {
    expect(workerScopePrompt(undefined)).toBe('');
    expect(workerScopePrompt([])).toBe('');
    const p = workerScopePrompt(['src/a.ts', 'src/b.ts']);
    expect(p).toContain('[TASK SCOPE]');
    expect(p).toContain('src/a.ts');
    expect(p).toContain('Do not modify any other file');
  });

  it('worker prompt görev kapsamını içerir, okuma worker’ına eklenmez', () => {
    const p = buildWorkerSystemPrompt(profile({ write: true, mode: 'build' }), 'base', [
      'src/a.ts',
    ]);
    expect(p).toContain('[TASK SCOPE]');
    expect(p).toContain('src/a.ts');
    const ro = buildWorkerSystemPrompt(profile(), 'base', ['src/a.ts']);
    expect(ro).not.toContain('[TASK SCOPE]');
  });

  it('runDelegation worker isteğine files taşır', async () => {
    const seen: Array<string[] | undefined> = [];
    const deps: TeamDeps = {
      profiles,
      runWorker: async (req) => {
        seen.push(req.files);
        return { text: 'ok', steps: 1 };
      },
    };
    await runDelegation([{ agentId: 'w1', task: 'edit', files: ['src/a.ts'] }], deps, []);
    expect(seen).toEqual([['src/a.ts']]);
  });

  it('rapor görev kapsamını gösterir', () => {
    const text = formatDelegationReport([
      {
        task: { agentId: 'w1', task: 'edit', files: ['src/a.ts'] },
        profile: writer('w1'),
        ok: true,
        text: 'done',
        steps: 1,
      },
    ]);
    expect(text).toContain('files: src/a.ts');
  });
});

describe('verifier rolü — salt-okunur zorlama + tekil doğrulayıcı', () => {
  it('verifier yazma yetkisi ve kapsamı düşürülür, modu ask olur', () => {
    const clean = normalizeTeamSpec({
      profiles: [
        profile({
          id: 'v',
          role: 'verifier',
          write: true,
          mode: 'build',
          writePaths: ['src'],
        } as Partial<AgentProfile>),
      ],
    });
    const v = clean?.profiles[0];
    expect(v?.role).toBe('verifier');
    expect(v?.write).toBeUndefined();
    expect(v?.writePaths).toBeUndefined();
    expect(v?.mode).toBe('ask');
  });

  it('takımda en fazla bir verifier kalır; ikincisi worker rolünde iner', () => {
    const clean = normalizeTeamSpec({
      profiles: [
        profile({ id: 'v1', role: 'verifier' } as Partial<AgentProfile>),
        profile({ id: 'v2', role: 'verifier' } as Partial<AgentProfile>),
      ],
    });
    expect(clean?.profiles.map((p) => p.role)).toEqual(['verifier', undefined]);
    expect(verifierProfile(clean?.profiles ?? [])?.id).toBe('v1');
  });

  it('verifier plan modunu korur; workerToolsMode build i ask e indirir', () => {
    const clean = normalizeTeamSpec({
      profiles: [profile({ id: 'v', role: 'verifier', mode: 'plan' } as Partial<AgentProfile>)],
    });
    expect(clean?.profiles[0].mode).toBe('plan');
    expect(workerToolsMode({ ...profile({ id: 'v' }), role: 'verifier', mode: 'build' })).toBe(
      'ask',
    );
    expect(workerToolsMode(profile({ write: true, mode: 'build' }))).toBe('build');
  });

  it('roster verifier i işaretler ve doğrulama döngüsü tarifini içerir', () => {
    const roster = teamRosterPrompt([
      profile({ id: 'w1' }),
      { ...profile({ id: 'checker' }), role: 'verifier' as const },
    ]);
    expect(roster).toContain('VERIFIER, read-only reviewer');
    expect(roster).toContain('"checker"');
    expect(roster).toContain('[ORCHESTRATION]');
    expect(roster).toContain('max 2 verification rounds');
    expect(roster).toContain('acceptance criteria');
  });

  it('verifier yoksa roster lead in kendini doğrulamasını ister', () => {
    const roster = teamRosterPrompt([profile({ id: 'w1' })]);
    expect(roster).toContain('verifying delegated results yourself');
    expect(roster).not.toContain('[ORCHESTRATION] For substantial tasks');
  });

  it('verifier worker promptu salt-okunur inceleme bloğunu taşır', () => {
    const prompt = buildWorkerSystemPrompt(
      { ...profile({ id: 'checker' }), role: 'verifier' as const },
      'base',
    );
    expect(prompt).toContain('[VERIFIER]');
    expect(prompt).toContain('never modify files');
    expect(prompt).not.toContain('[WRITE WORKER]');
  });
});

describe('A2 — yazma kapsamı (writePaths) normalizasyonu', () => {
  it('writePaths yalnız yazabilen profilde korunur', () => {
    const clean = normalizeTeamSpec({
      profiles: [
        profile({ id: 'w', write: true, writePaths: ['src/lib/'] }),
        profile({ id: 'r', write: false, writePaths: ['src'] }),
      ],
    });
    expect(clean?.profiles[0].writePaths).toEqual(['src/lib']);
    expect(clean?.profiles[1].writePaths).toBeUndefined();
  });

  it('güvensiz kapsam yolları süzülür, hepsi geçersizse alan düşer', () => {
    const clean = normalizeTeamSpec({
      profiles: [
        profile({ id: 'w', write: true, writePaths: ['../out', '/etc', '.git'] }),
        profile({ id: 'w2', write: true, writePaths: ['/etc', 'src/ok'] }),
      ],
    });
    expect(clean?.profiles[0].writePaths).toBeUndefined();
    expect(clean?.profiles[1].writePaths).toEqual(['src/ok']);
  });

  it('roster kapsamı gösterir', () => {
    const prompt = teamRosterPrompt([profile({ write: true, writePaths: ['src/lib'] })]);
    expect(prompt).toContain('scope: src/lib');
  });

  it('worker prompt zorunlu kapsamı vurgular', () => {
    const p = buildWorkerSystemPrompt(profile({ write: true, writePaths: ['src/lib'] }), 'base');
    expect(p).toContain('[WRITE PATHS]');
    expect(p).toContain('src/lib');
  });
});
