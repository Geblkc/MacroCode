import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearSkills,
  getSkill,
  listSkills,
  parseSkillFile,
  registerBuiltinSkills,
  registerSkill,
  skillTokens,
  skillsPrompt,
  unknownSkillTokens,
} from './skills';

describe('Faz 12 — skill registry', () => {
  beforeEach(() => {
    clearSkills();
    registerBuiltinSkills();
  });

  it('yerleşik skill modül yüklendiğinde ve clear+re-register sonrası hazır', () => {
    expect(getSkill('repo-guide')?.source).toBe('builtin');
    clearSkills();
    expect(getSkill('repo-guide')).toBeUndefined();
    registerBuiltinSkills();
    expect(getSkill('repo-guide')).toBeDefined();
  });

  it('geçersiz ad reddedilir (boş, kısa, uzun, karakter)', () => {
    expect(() => registerSkill({ name: 'x', description: '', prompt: 'p' })).toThrow();
    expect(() => registerSkill({ name: 'a'.repeat(33), description: '', prompt: 'p' })).toThrow();
    expect(() => registerSkill({ name: 'Büyük Harf', description: '', prompt: 'p' })).toThrow();
    // Sınır uzunluklar (2 ve 32) geçerli.
    expect(() => registerSkill({ name: 'ab', description: '', prompt: 'p' })).not.toThrow();
    expect(() =>
      registerSkill({ name: 'a'.repeat(32), description: '', prompt: 'p' }),
    ).not.toThrow();
  });

  it('listSkills ada göre sıralı', () => {
    registerSkill({ name: 'zeta', description: 'z', prompt: 'p' });
    registerSkill({ name: 'alpha', description: 'a', prompt: 'p' });
    expect(listSkills().map((s) => s.name)).toEqual([
      'alpha',
      'code-review',
      'commit-msg',
      'debug',
      'repo-guide',
      'test-first',
      'zeta',
    ]);
  });
});

describe('Faz 12 — SKILL.md ayrıştırma', () => {
  it('frontmatter açıklaması ve gövde talimatını ayırır', () => {
    const skill = parseSkillFile(
      'Deploy-Checklist',
      '---\ndescription: Deploy öncesi kontrol\n---\n1. diff listele\n2. test çalıştır\n',
    );
    expect(skill).toEqual({
      name: 'deploy-checklist',
      description: 'Deploy öncesi kontrol',
      prompt: '1. diff listele\n2. test çalıştır',
      source: 'file',
    });
  });

  it('frontmatter yoksa tüm içerik talimattır', () => {
    const skill = parseSkillFile('plain', 'önce repoyu oku\nsonra yaz');
    expect(skill?.description).toBe('');
    expect(skill?.prompt).toBe('önce repoyu oku\nsonra yaz');
  });

  it('boş gövde ya da geçersiz ad → null (atlanır)', () => {
    expect(parseSkillFile('ok-name', '---\ndescription: x\n---\n   \n')).toBeNull();
    expect(parseSkillFile('bad name!', 'talimat')).toBeNull();
  });

  it('çok uzun açıklama 200 karakterde kırpılır', () => {
    const skill = parseSkillFile('long', `---\ndescription: ${'a'.repeat(400)}\n---\ntalimat`);
    expect(skill?.description).toHaveLength(200);
  });
});

describe('Faz 12 — @isim çağrı sözdizimi', () => {
  beforeEach(() => {
    clearSkills();
    registerBuiltinSkills();
  });

  it('birden çok çağrıyı sırayla, tekrarsız döner', () => {
    expect(skillTokens('önce @repo-guide sonra @deploy-checklist ve tekrar @repo-guide')).toEqual([
      'repo-guide',
      'deploy-checklist',
    ]);
  });

  it('satır başı ve noktalama sonrası çağrıyı yakalar', () => {
    expect(skillTokens('@repo-guide\nplanı anlat')).toEqual(['repo-guide']);
    expect(skillTokens('kullan @deploy-checklist, sonra dur')).toEqual(['deploy-checklist']);
    expect(skillTokens('(@repo-guide) şart')).toEqual(['repo-guide']);
  });

  it('e-posta/mention olmayan yazımlarda tetiklenmez', () => {
    expect(skillTokens('user@example.com adresine yaz')).toEqual([]);
    expect(skillTokens('logo@2x.png kullan')).toEqual([]); // "2x" çok kısa + nokta sürer
    expect(skillTokens('para@@repo-guide')).toEqual([]); // @@ öncesi boşluk/@ değil
  });

  it('en fazla 8 çağrı döner', () => {
    const txt = Array.from({ length: 12 }, (_, i) => `@s${i}v${i}`).join(' ');
    expect(skillTokens(txt)).toHaveLength(8);
  });

  it('unknownSkillTokens kayıtlı olmayanları süzer', () => {
    registerSkill({ name: 'repo-guide', description: '', prompt: 'p', source: 'builtin' });
    expect(unknownSkillTokens('@repo-guide ve @yok')).toEqual(['yok']);
  });

  it("skillsPrompt sadece seçilen skill'leri yazar", () => {
    registerSkill({ name: 'deploy-checklist', description: '', prompt: 'deploy disiplini' });
    const out = skillsPrompt(['deploy-checklist', 'repo-guide', 'yok']);
    expect(out).toContain('[skill:deploy-checklist] deploy disiplini');
    expect(out).toContain('[skill:repo-guide] ');
    expect(out.match(/\[skill:/g)).toHaveLength(2);
    expect(skillsPrompt([])).toBe('');
  });

  it("tüm yerleşik skill'ler geçerli, tekil ve dolu", () => {
    const builtins = listSkills().filter((s) => s.source === 'builtin');
    expect(builtins.map((s) => s.name)).toEqual([
      'code-review',
      'commit-msg',
      'debug',
      'repo-guide',
      'test-first',
    ]);
    for (const s of builtins) {
      expect(s.prompt.trim().length).toBeGreaterThan(20);
      expect(s.description.trim().length).toBeGreaterThan(0);
      expect(s.description.length).toBeLessThanOrEqual(200);
    }
  });
});
