import { describe, expect, it } from 'vitest';
import {
  mergeRepoTeam,
  parseFrontmatter,
  parseRepoTeamDefs,
  type RepoDefFile,
} from './repoTeamDefs';
import type { AgentProfile } from '../../types';

const agentMd = (id: string, attrs: string, body = 'You review code.') =>
  `---\nid: ${id}\n${attrs}\n---\n${body}`;

describe('P1 — depo seviyesi takım tanımları', () => {
  it('frontmatter ayrıştırır; olmayan/bozuk blok null', () => {
    expect(parseFrontmatter('plain markdown')).toBeNull();
    expect(parseFrontmatter('---\nname: "A"\n---\nBody')).toEqual({
      attrs: { name: 'A' },
      body: 'Body',
    });
    const crlf = parseFrontmatter('\uFEFF---\r\nid: x\r\n# comment\r\nno-colon\r\n---\r\n');
    expect(crlf?.attrs).toEqual({ id: 'x' });
    expect(crlf?.body).toBe('');
  });

  it('ajan dosyalarını güvenli profile çevirir; eksik alanlar hata listesine düşer', () => {
    const files: RepoDefFile[] = [
      {
        path: '.macrocode/agents/reviewer.md',
        content: agentMd(
          'reviewer',
          'name: Reviewer\nprovider: anthropic\nmodel: claude-x\nmode: ask\nrole: verifier',
        ),
      },
      {
        path: '.macrocode/agents/writer.md',
        content: agentMd(
          'Writer',
          'provider: openai\nmodel: gpt-x\nmode: build\nwrite: true\nwritePaths: src/lib, ../bad, docs',
          '  Write only inside scope.  ',
        ),
      },
      {
        path: '.macrocode/agents/ro.md',
        content: agentMd('ro', 'provider: deepseek\nmodel: ds-x\nmode: build\nwrite: false'),
      },
      {
        path: '.macrocode/agents/bad.md',
        content: 'no frontmatter',
      },
      {
        path: '.macrocode/agents/unknown.md',
        content: agentMd('u', 'provider: notaprovider\nmodel: m'),
      },
      { path: '.macrocode/agents/readme.txt', content: 'ignored extension' },
    ];
    const parsed = parseRepoTeamDefs(files);
    expect(parsed.agents.map((a) => a.id)).toEqual(['reviewer', 'writer', 'ro']);
    expect(parsed.agents[0]).toMatchObject({ role: 'verifier', mode: 'ask' });
    expect(parsed.agents[0].write).toBeUndefined();
    expect(parsed.agents[1]).toMatchObject({
      id: 'writer',
      write: true,
      mode: 'build',
      writePaths: ['src/lib', 'docs'],
      systemPrompt: 'Write only inside scope.',
    });
    // `write: false` ile `build` kabul edilmez → güvenli taraf `ask`.
    expect(parsed.agents[2]).toMatchObject({ id: 'ro', mode: 'ask' });
    expect(parsed.errors).toHaveLength(2);
    expect(parsed.errors[0]).toContain('bad.md');
    expect(parsed.errors[1]).toContain('unknown.md');
  });

  it('takım dosyaları: ajan referansı + eksik ajan + tam profil listesi + bozuk JSON', () => {
    const files: RepoDefFile[] = [
      {
        path: '.macrocode/agents/reviewer.md',
        content: agentMd('reviewer', 'provider: anthropic\nmodel: claude-x\nrole: verifier'),
      },
      {
        path: '.macrocode/agents/writer.md',
        content: agentMd('writer', 'provider: openai\nmodel: gpt-x\nwrite: true'),
      },
      {
        path: '.macrocode/teams/review.json',
        content: JSON.stringify({
          name: 'Review Team',
          isolation: 'worktree',
          agents: ['reviewer', 'writer', 'ghost'],
        }),
      },
      {
        path: '.macrocode/teams/custom.json',
        content: JSON.stringify({
          profiles: [{ id: 'custom', name: 'Custom', provider: 'deepseek', model: 'ds-x' }],
        }),
      },
      {
        path: '.macrocode/teams/full.json',
        content: JSON.stringify({ name: 'Bad', profiles: [{ id: 'x' }] }),
      },
      { path: '.macrocode/teams/broken.json', content: '{' },
      { path: '.macrocode/teams/array.json', content: '[]' },
      { path: '.macrocode/teams/note.md', content: 'ignored' },
    ];
    const parsed = parseRepoTeamDefs(files);
    expect(parsed.teams.map((t) => t.name)).toEqual(['review-team', 'custom']);
    const review = parsed.teams[0];
    expect(review.profiles.map((p) => p.id)).toEqual(['reviewer', 'writer']);
    expect(review.isolation).toBe('worktree');
    expect(review.missing).toEqual(['ghost']);
    expect(parsed.teams[1]).toMatchObject({ name: 'custom' });
    expect(parsed.teams[1].profiles[0].id).toBe('custom');
    expect(parsed.errors).toEqual(
      expect.arrayContaining([
        expect.stringContaining('full.json'),
        expect.stringContaining('broken.json'),
        expect.stringContaining('array.json'),
      ]),
    );
  });

  it('mergeRepoTeam mevcut profilleri korur, aynı kimliği günceller ve sınırı uygular', () => {
    const current: AgentProfile[] = [
      { id: 'own', name: 'Own', provider: 'anthropic', model: 'claude-y', mode: 'ask' },
      { id: 'writer', name: 'Old', provider: 'openai', model: 'old', mode: 'ask' },
    ];
    const parsed = parseRepoTeamDefs([
      {
        path: '.macrocode/agents/writer.md',
        content: agentMd('writer', 'name: New\nprovider: openai\nmodel: gpt-x\nwrite: true'),
      },
      {
        path: '.macrocode/agents/reader.md',
        content: agentMd('reader', 'provider: deepseek\nmodel: ds-x'),
      },
      {
        path: '.macrocode/teams/t.json',
        content: JSON.stringify({ isolation: 'worktree', agents: ['writer', 'reader'] }),
      },
    ]);
    const def = parsed.teams[0];
    const merged = mergeRepoTeam(current, def, 10);
    expect(merged?.profiles.map((p) => p.id)).toEqual(['own', 'writer', 'reader']);
    expect(merged?.profiles[1]).toMatchObject({ name: 'New', write: true, mode: 'build' });
    expect(merged?.isolation).toBe('worktree');
    // Kapasite doluysa yeni profil eklenmez ama mevcut güncellenir.
    const capped = mergeRepoTeam(current, def, 2);
    expect(capped?.profiles.map((p) => p.id)).toEqual(['own', 'writer']);
    // Yazabilen profil yoksa worktree anlamsız → shared (isolation undefined).
    const roDef = { ...def, profiles: def.profiles.filter((p) => !p.write) };
    expect(mergeRepoTeam([], roDef, 10)?.isolation).toBeUndefined();
  });
});
