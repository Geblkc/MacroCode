import { describe, expect, it } from 'vitest';
import type { AgentProfile } from '../types';
import { MAX_TEAM_PROFILES } from './engine/team';
import {
  buildProfileFromAdd,
  canAddProfile,
  delegatePrompt,
  describeTeam,
  parseTeamCommand,
  removeProfileFromTeam,
  teamSlug,
} from './teamCommand';

const profile = (over: Partial<AgentProfile> = {}): AgentProfile => ({
  id: 'reviewer',
  name: 'Reviewer',
  provider: 'anthropic',
  model: 'claude-opus-5-5',
  mode: 'ask',
  ...over,
});

describe('C1 — parseTeamCommand', () => {
  it('argümansız çağrı listeler', () => {
    expect(parseTeamCommand('')).toEqual({ kind: 'list' });
    expect(parseTeamCommand('  ')).toEqual({ kind: 'list' });
    expect(parseTeamCommand('list')).toEqual({ kind: 'list' });
    expect(parseTeamCommand('ls')).toEqual({ kind: 'list' });
  });

  it('clear/reset takımı kaldırır', () => {
    expect(parseTeamCommand('clear')).toEqual({ kind: 'clear' });
    expect(parseTeamCommand('reset')).toEqual({ kind: 'clear' });
  });

  it('remove kimlik ister', () => {
    expect(parseTeamCommand('remove abc')).toEqual({ kind: 'remove', id: 'abc' });
    expect(parseTeamCommand('rm abc')).toEqual({ kind: 'remove', id: 'abc' });
    expect(parseTeamCommand('remove')).toEqual({ kind: 'invalid', reason: 'missingId' });
  });

  it('delegate görev metnini birleştirir', () => {
    expect(parseTeamCommand('delegate auth testlerini yaz')).toEqual({
      kind: 'delegate',
      task: 'auth testlerini yaz',
    });
    expect(parseTeamCommand('delegate')).toEqual({ kind: 'invalid', reason: 'missingTask' });
  });

  it('add: model + --write', () => {
    const cmd = parseTeamCommand('add gpt-5 --write');
    expect(cmd).toMatchObject({ kind: 'add', model: 'gpt-5', write: true });
  });

  it('add: --name ve --scope', () => {
    const cmd = parseTeamCommand(
      'add claude-opus-5-5 --write --name Reviewer --scope src/lib,docs',
    );
    expect(cmd).toMatchObject({
      kind: 'add',
      model: 'claude-opus-5-5',
      name: 'Reviewer',
      write: true,
      scope: ['src/lib', 'docs'],
    });
  });

  it('add: --scope= virgüllü biçim', () => {
    const cmd = parseTeamCommand('add m --scope=a,b');
    expect(cmd).toMatchObject({ kind: 'add', scope: ['a', 'b'] });
  });

  it('add: --read yazmayı kapatır, --plan modu taşır', () => {
    expect(parseTeamCommand('add m --write --read')).toMatchObject({ write: false });
    expect(parseTeamCommand('add m --plan')).toMatchObject({ mode: 'plan' });
    expect(parseTeamCommand('add m --ask')).toMatchObject({ mode: 'ask' });
  });

  it('model yoksa missingModel', () => {
    expect(parseTeamCommand('add')).toEqual({ kind: 'invalid', reason: 'missingModel' });
    expect(parseTeamCommand('add --write')).toEqual({
      kind: 'invalid',
      reason: 'missingModel',
    });
  });

  it('bilinmeyen alt komut usage hatası verir', () => {
    expect(parseTeamCommand('nope')).toEqual({ kind: 'invalid', reason: 'unknownSub' });
  });
});

describe('C1 — buildProfileFromAdd', () => {
  it('yazma isteği build modunu ve write bayrağını getirir', () => {
    const p = buildProfileFromAdd(
      { kind: 'add', model: 'gpt-5', write: true, scope: ['src/lib'] },
      'openai',
      [],
    );
    expect(p).toMatchObject({
      id: 'gpt-5',
      provider: 'openai',
      model: 'gpt-5',
      mode: 'build',
      write: true,
      writePaths: ['src/lib'],
    });
  });

  it('yazma yoksa salt-okunur kalır ve kapsam taşınmaz', () => {
    const p = buildProfileFromAdd(
      { kind: 'add', model: 'gpt-5', write: false, scope: ['src/lib'] },
      'openai',
      [],
    );
    expect(p.mode).toBe('ask');
    expect(p.write).toBeUndefined();
    expect(p.writePaths).toBeUndefined();
  });

  it('--plan modu salt-okunur profilde korunur', () => {
    const p = buildProfileFromAdd(
      { kind: 'add', model: 'm', write: false, scope: [], mode: 'plan' },
      'openai',
      [],
    );
    expect(p.mode).toBe('plan');
  });

  it('kimlik çakışmasını -2 sonekiyle çözer', () => {
    const p = buildProfileFromAdd(
      { kind: 'add', model: 'gpt-5', write: false, scope: [] },
      'openai',
      [profile({ id: 'gpt-5' }), profile({ id: 'gpt-5-2' })],
    );
    expect(p.id).toBe('gpt-5-3');
  });

  it('ad verilmezse model sonundan türetilir', () => {
    const p = buildProfileFromAdd(
      { kind: 'add', model: 'anthropic/claude-opus-5-5', write: false, scope: [] },
      'anthropic',
      [],
    );
    expect(p.name).toBe('claude-opus-5-5');
    expect(p.id).toBe('claude-opus-5-5');
  });
});

describe('C1 — takım yardımcıları', () => {
  it('describeTeam boş takımda boş dizi döner', () => {
    expect(describeTeam(undefined)).toEqual([]);
    expect(describeTeam({ profiles: [] })).toEqual([]);
  });

  it('describeTeam kapsamı ve yazma yetkisini gösterir', () => {
    const lines = describeTeam({
      profiles: [profile({ write: true, mode: 'build', writePaths: ['src/lib'] })],
    });
    expect(lines[0]).toContain('reviewer');
    expect(lines[0]).toContain('anthropic/claude-opus-5-5');
    expect(lines[0]).toContain('write');
    expect(lines[0]).toContain('scope: src/lib');
  });

  it('canAddProfile azami sayıyı uygular', () => {
    expect(canAddProfile(undefined)).toBe(true);
    const full = {
      profiles: Array.from({ length: MAX_TEAM_PROFILES }, (_, i) => profile({ id: `a${i}` })),
    };
    expect(canAddProfile(full)).toBe(false);
  });

  it('removeProfileFromTeam profili düşürür, boşalınca null döner', () => {
    const team = { profiles: [profile(), profile({ id: 'writer' })] };
    expect(removeProfileFromTeam(team, 'reviewer')?.profiles.map((p) => p.id)).toEqual(['writer']);
    expect(removeProfileFromTeam({ profiles: [profile()] }, 'reviewer')).toBeNull();
  });

  it('removeProfileFromTeam bilinmeyen kimlikte takımı küçültmez', () => {
    const team = { profiles: [profile()] };
    expect(removeProfileFromTeam(team, 'yok')?.profiles).toHaveLength(1);
  });

  it('teamSlug güvenli kimlik üretir', () => {
    expect(teamSlug('My Agent!')).toBe('my-agent');
    expect(teamSlug('   ')).toBe('agent');
    expect(teamSlug('A'.repeat(40))).toHaveLength(24);
  });

  it('delegatePrompt delegate aracını işaret eder', () => {
    const p = delegatePrompt('  auth testleri  ');
    expect(p).toContain('delegate');
    expect(p).toContain('auth testleri');
  });
});
