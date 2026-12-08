/**
 * Faz 12 — skill dosyalarının diskten yüklenmesi.
 *
 * Skill'ler `~/.macrocode/skills/<isim>/SKILL.md` içinde yaşar — **global**,
 * workspace köküne bağlı değil: tek bir skill kümesi her projede çalışır.
 * Okuma **yalnız** Rust `skills_list` komutu üzerinden yapılır (komut ev
 * dizinini çözer, symlink kaçışını ve boyut/ad sınırlarını denetler).
 *
 * Yükleme **otomatik değildir**: kullanıcı `/skill refresh` çalıştırdığında
 * registry temizlenir, yerleşikler geri gelir ve diskteki skill'ler parse
 * edilip kaydedilir. Bozuk/geçersiz girdiler atlanır (sayısı rapora girer).
 */
import { registerSkill, registerBuiltinSkills, clearSkills, parseSkillFile } from './skills';

/** Rust `skills_list` satırı — ham içerik, ayrıştırma TS tarafında yapılır. */
export interface SkillFileEntry {
  name: string;
  content: string;
}

async function invokeRust<T>(cmd: string, args: Record<string, unknown>): Promise<T> {
  if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<T>(cmd, args);
  }
  throw new Error(`${cmd} yalnızca Tauri'de çalışır`);
}

/** Ev dizindeki skill dosyaları (`~/.macrocode/skills/<isim>/SKILL.md`). */
export async function fetchSkillFiles(): Promise<SkillFileEntry[]> {
  return invokeRust<SkillFileEntry[]>('skills_list', {});
}

export interface SkillReloadResult {
  /** Başarıyla kaydedilen dosya skill'i sayısı. */
  loaded: number;
  /** Yüklenen skill isimleri (sıralı). */
  names: string[];
  /** Atlanan (bozuk/geçersiz/çok büyük) girdi sayısı. */
  skipped: number;
}

/**
 * `/skill refresh`: registry temizlenir, yerleşikler geri gelir, diskteki
 * skill'ler parse edilip kaydedilir. Hata (jail/reddi, IO) fırlatılır —
 * çağıran (`App.tsx`) hata satırı gösterir.
 */
export async function reloadSkillsFromDisk(): Promise<SkillReloadResult> {
  const files = await fetchSkillFiles();
  clearSkills();
  registerBuiltinSkills();
  const names: string[] = [];
  let skipped = 0;
  for (const f of files) {
    const skill = parseSkillFile(f.name, f.content);
    if (!skill) {
      skipped += 1;
      continue;
    }
    try {
      registerSkill(skill);
      names.push(skill.name);
    } catch {
      skipped += 1;
    }
  }
  names.sort((a, b) => a.localeCompare(b));
  return { loaded: names.length, names, skipped };
}
