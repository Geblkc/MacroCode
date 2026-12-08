/**
 * Faz 12 — Skill registry + dosya ayrıştırma + `@isim` çağrı sözdizimi.
 *
 * Skill'ler iki kaynaktan gelir:
 *  - `builtin`: kod içinde kayıtlı örnek skill (`repo-guide`) — opt-in'dir,
 *    eskiden her zaman system prompt'a yazılıyordu; artık `@repo-guide`
 *    yazıldığında eklenir (diğer tüm skill'lerle aynı kural).
 *  - `file`: `.macrocode/skills/<isim>/SKILL.md` — `/skill refresh` ile
 *    diskten yüklenir (okuma Rust `skills_list` üzerinden, jail'li).
 *
 * Kullanım: kullanıcı mesajda `@isim` yazar; `skillTokens` çağrıları
 * ayrıştırır, `useAgent` sadece seçilen skill'lerin talimatını system
 * prompt'a ekler (önceden tümü eklenirdi — token maliyeti + kontrolsüzlük).
 */
export interface Skill {
  name: string;
  description: string;
  /** Agent system prompt'una eklenen talimat. */
  prompt: string;
  /** Kaynak: kod içi yerleşik mi, diskten mi yüklendi? (`/skill` çıktısı) */
  source: 'builtin' | 'file';
}

/** Skill adı deseni — dosya/dizin adlarıyla birebir aynı kural (Rust: `valid_skill_name`). */
const SKILL_NAME_RE = /^[a-z0-9-_]{2,32}$/;

const registry = new Map<string, Skill>();

export function registerSkill(skill: Omit<Skill, 'source'> & { source?: Skill['source'] }): void {
  const name = skill.name.trim().toLowerCase();
  if (!name) throw new Error('skill adı boş olamaz');
  if (!SKILL_NAME_RE.test(name)) {
    throw new Error('skill adı: [a-z0-9-_], 2-32 karakter');
  }
  registry.set(name, { ...skill, name, source: skill.source ?? 'file' });
}

/** Yerleşik skill'leri (yeniden) kaydeder — `clearSkills` sonrası toparlanma. */
export function registerBuiltinSkills(): void {
  // Yerleşik örnek skill (dosya okuma disiplini).
  registerSkill({
    name: 'repo-guide',
    description: 'Projeyi değiştirmeden önce ilgili dosyaları oku',
    prompt:
      'Kod değiştirmeden önce read_file/list_dir/grep ile ilgili dosyaları oku. Varsayım yapma.',
    source: 'builtin',
  });
}

// Modül yüklendiğinde yerleşik skill'ler hazır olur (kullanım opt-in: @repo-guide).
registerBuiltinSkills();

export function listSkills(): Skill[] {
  return [...registry.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function getSkill(name: string): Skill | undefined {
  return registry.get(name.trim().toLowerCase());
}

export function clearSkills(): void {
  registry.clear();
}

export function skillsPrompt(names: string[]): string {
  const found = names.map((n) => getSkill(n)).filter((s): s is Skill => !!s);
  if (found.length === 0) return '';
  return found.map((s) => `[skill:${s.name}] ${s.prompt}`).join('\n');
}

/**
 * `SKILL.md` içeriğini skill'e çevirir — saf (test edilebilir).
 *
 * Format: isteğe bağlı frontmatter (`---` arası tek satır `description:`)
 * + gövde (talimat metni). Geçersiz ad ya da boş gövde → `null` (atlanır).
 */
export function parseSkillFile(name: string, content: string): Skill | null {
  const clean = name.trim().toLowerCase();
  if (!SKILL_NAME_RE.test(clean)) return null;
  let description = '';
  let body = content;
  const fm = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(content);
  if (fm) {
    const line = /^description:\s*(.*)$/m.exec(fm[1]);
    if (line) description = line[1].trim().slice(0, 200);
    body = content.slice(fm[0].length);
  }
  const prompt = body.trim();
  if (!prompt) return null; // gövdesiz skill çağrılmayı hak etmez
  return { name: clean, description, prompt, source: 'file' };
}

/**
 * Mesajdaki `@isim` çağrılarını ayrıştırır (sıra korunur, tekrarsız, max 8).
 *
 * `@` satır başında ya da boşluk/`(` sonrasında gelmeli; ad `[a-z0-9-_]{2,32}`
 * ve ardından boşluk, yaygın noktalama (`,.;:!?)`) ya da satır sonu gelmeli.
 * Bu sınır `user@example.com` gibi yazımların "skill çağrısı" sanılmasını
 * engeller (e-posta adresi noktayla sürer, `@` öncesi boşluk da yoktur).
 */
const SKILL_TOKEN_RE = /(?:^|[\s(])@([a-z0-9-_]{2,32})(?=[\s,.;:!?)]|$)/g;
const MAX_SKILL_TOKENS = 8;

export function skillTokens(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(SKILL_TOKEN_RE)) {
    const name = m[1].toLowerCase();
    if (!out.includes(name)) out.push(name);
    if (out.length >= MAX_SKILL_TOKENS) break;
  }
  return out;
}

/** Mesajdaki çağrılardan kayıtlı olmayanlar (kullanıcıya ipucu için). */
export function unknownSkillTokens(text: string): string[] {
  return skillTokens(text).filter((n) => !getSkill(n));
}
