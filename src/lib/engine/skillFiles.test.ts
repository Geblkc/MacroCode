import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => invokeMock(...(args as [string])),
}));

import { clearSkills, getSkill, listSkills, registerBuiltinSkills } from './skills';
import { fetchSkillFiles, reloadSkillsFromDisk } from './skillFiles';

/** `__TAURI_INTERNALS__` yoksa invokeRust reddeder — Tauri ortamını taklit et. */
function fakeTauri(): void {
  (globalThis as unknown as { window: unknown }).window = { __TAURI_INTERNALS__: {} };
}

describe('Faz 12 — skill dosyaları', () => {
  beforeEach(() => {
    fakeTauri();
    invokeMock.mockReset();
    clearSkills();
    registerBuiltinSkills();
  });

  afterEach(() => {
    delete (globalThis as unknown as { window?: unknown }).window;
  });

  it("fetchSkillFiles skills_list çağırır (argümansız — ev dizini Rust'ta çözülür)", async () => {
    invokeMock.mockResolvedValue([{ name: 'deploy-checklist', content: 'x' }]);
    const out = await fetchSkillFiles();
    expect(invokeMock).toHaveBeenCalledWith('skills_list', {});
    expect(out).toEqual([{ name: 'deploy-checklist', content: 'x' }]);
  });

  it("refresh: disk skill'lerini kaydeder, yerleşikleri korur, bozukları atlar", async () => {
    invokeMock.mockResolvedValue([
      { name: 'deploy-checklist', content: '---\ndescription: Deploy öncesi\n---\n1. diff' },
      { name: 'bad name!', content: 'talimat' }, // geçersiz ad → atlanır
      { name: 'bos', content: '---\ndescription: x\n---\n\n' }, // boş gövde → atlanır
    ]);
    const res = await reloadSkillsFromDisk();
    expect(res.loaded).toBe(1);
    expect(res.names).toEqual(['deploy-checklist']);
    expect(res.skipped).toBe(2);
    expect(getSkill('deploy-checklist')?.prompt).toBe('1. diff');
    // Yerleşik skill yeniden kaydolmuş olmalı (clearSkills + re-register).
    expect(getSkill('repo-guide')?.source).toBe('builtin');
  });

  it('refresh: boş disk → sadece yerleşikler kalır', async () => {
    invokeMock.mockResolvedValue([]);
    const res = await reloadSkillsFromDisk();
    expect(res.loaded).toBe(0);
    expect(listSkills().map((s) => s.name)).toEqual([
      'code-review',
      'commit-msg',
      'debug',
      'repo-guide',
      'test-first',
    ]);
  });

  it('refresh: invoke hatası fırlatılır (App hata satırı gösterir)', async () => {
    invokeMock.mockRejectedValue(new Error('jail'));
    await expect(reloadSkillsFromDisk()).rejects.toThrow('jail');
  });
});
