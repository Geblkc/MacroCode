/**
 * P1 — depo seviyesi takım tanımları (`.macrocode/agents`, `.macrocode/teams`).
 *
 * Ekip tanımını her oturumda elle yeniden kurmak yerine projeyle birlikte
 * sürüm kontrolüne koymayı sağlar:
 *
 * - `.macrocode/agents/<id>.md` — YAML-benzeri ön-blok + rol talimatı:
 *   `id`, `name`, `provider`, `model`, `mode` (`ask|plan|build`),
 *   `write` (`true|false`), `writePaths` (virgülle), `role` (`verifier`).
 * - `.macrocode/teams/<name>.json` — `{ "isolation": "worktree", "agents":
 *   ["id1", "id2"] }` veya tam `profiles` listesi. `.md` takım dosyası
 *   desteklenmez (makine-okunur JSON tek biçimdir).
 *
 * Güvenlik: dosya içeriği yalnız **öneri**dir; profiller `normalizeTeamSpec`
 * ile süzülür (verifier en fazla bir, yazma yalnız açık `write: true`,
 * kapsam dışı yollar atılır). Tanımlar oturuma otomatik uygulanmaz; kullanıcı
 * TeamPane'de açıkça uygular. Saf modül: ağ/store bağımlılığı yok.
 */
import type { AgentProfile, TeamIsolation, TeamSpec } from '../../types';
import { normalizeTeamSpec } from './team';

export interface RepoDefFile {
  /** Workspace-göreli yol (ör. `.macrocode/agents/reviewer.md`). */
  path: string;
  content: string;
}

export interface RepoTeamDef {
  /** Takım adı (`teams/<name>.json` dosya adı veya `name` alanı). */
  name: string;
  path: string;
  isolation?: TeamIsolation;
  profiles: AgentProfile[];
  /** Bilinmeyen ajan kimlikleri (uyarı için). */
  missing: string[];
}

export interface ParsedRepoDefs {
  agents: AgentProfile[];
  teams: RepoTeamDef[];
  errors: string[];
}

const MAX_FILES = 64;
const MAX_AGENT_FILE_CHARS = 64 * 1024;
const MAX_TEAM_FILE_CHARS = 64 * 1024;
const MAX_PROMPT_CHARS = 4_000;

/** Basit `key: value` ön-blok ayrıştırıcı (bağımlılık yok). */
export function parseFrontmatter(text: string): {
  attrs: Record<string, string>;
  body: string;
} | null {
  const match = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!match) return null;
  const attrs: Record<string, string> = {};
  for (const rawLine of match[1].split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    let value = line.slice(idx + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    attrs[key] = value;
  }
  return { attrs, body: match[2].trim() };
}

function parseBool(raw: string | undefined): boolean {
  return raw === 'true' || raw === '1' || raw === 'yes';
}

function parseAgentFile(file: RepoDefFile): { profile?: AgentProfile; error?: string } {
  if (file.content.length > MAX_AGENT_FILE_CHARS) {
    return { error: `${file.path}: file too large` };
  }
  const parsed = parseFrontmatter(file.content);
  if (!parsed) return { error: `${file.path}: missing frontmatter` };
  const a = parsed.attrs;
  const base = file.path.split('/').pop() ?? '';
  const fileId = base.replace(/\.md$/i, '');
  const id = (a.id || fileId).trim();
  const acp = (a.acp || a.acpagent || '').trim();
  const provider = (a.provider || '').trim();
  const model = (a.model || '').trim();
  if (!id || (!acp && (!provider || !model))) {
    return { error: `${file.path}: id and (provider + model or acp) are required` };
  }
  const modeRaw = (a.mode || 'ask').toLowerCase();
  const mode: AgentProfile['mode'] =
    modeRaw === 'build' ? 'build' : modeRaw === 'plan' ? 'plan' : 'ask';
  const role = a.role === 'verifier' ? ('verifier' as const) : undefined;
  const write = role || acp ? false : parseBool(a.write);
  const writePaths = (a.writepaths || a['write-paths'] || '')
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);
  const systemPrompt = parsed.body.slice(0, MAX_PROMPT_CHARS).trim();
  const profile: AgentProfile = {
    id,
    name: (a.name || id).trim(),
    provider: (acp ? 'openai' : provider) as AgentProfile['provider'],
    model: acp ? `acp:${acp}` : model,
    mode: write ? 'build' : mode,
    ...(acp ? { acpAgentId: acp } : {}),
    ...(role ? { role } : {}),
    ...(write ? { write: true } : {}),
    ...(write && writePaths.length > 0 ? { writePaths } : {}),
    ...(systemPrompt ? { systemPrompt } : {}),
  };
  return { profile };
}

function normalizeTeamName(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
}

/**
 * Depo dosyalarını ayrıştırır. Geçersiz dosyalar sessizce yutulmaz: hata
 * listesine kısa bir satır düşer, geçerli tanımlar yine döner.
 */
export function parseRepoTeamDefs(files: readonly RepoDefFile[]): ParsedRepoDefs {
  const errors: string[] = [];
  const agents: AgentProfile[] = [];
  const agentById = new Map<string, AgentProfile>();
  const teamFiles: RepoDefFile[] = [];
  let examined = 0;
  for (const file of files) {
    if (examined >= MAX_FILES) {
      errors.push('too many repo definition files (max 64)');
      break;
    }
    if (!file || typeof file.path !== 'string' || typeof file.content !== 'string') continue;
    const path = file.path.replace(/\\/g, '/');
    if (path.startsWith('.macrocode/agents/') && /\.md$/i.test(path)) {
      examined++;
      const res = parseAgentFile(file);
      if (res.error) {
        errors.push(res.error);
        continue;
      }
      if (!res.profile) continue;
      const normalized = normalizeTeamSpec({ profiles: [res.profile] })?.profiles[0];
      if (!normalized) {
        errors.push(`${path}: invalid provider or profile`);
        continue;
      }
      if (!agentById.has(normalized.id)) {
        agentById.set(normalized.id, normalized);
        agents.push(normalized);
      }
    } else if (path.startsWith('.macrocode/teams/') && /\.json$/i.test(path)) {
      examined++;
      teamFiles.push({ path, content: file.content });
    }
  }
  const teams: RepoTeamDef[] = [];
  for (const file of teamFiles) {
    if (file.content.length > MAX_TEAM_FILE_CHARS) {
      errors.push(`${file.path}: file too large`);
      continue;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(file.content);
    } catch {
      errors.push(`${file.path}: invalid JSON`);
      continue;
    }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      errors.push(`${file.path}: expected an object`);
      continue;
    }
    const r = raw as Record<string, unknown>;
    const fallbackName = (file.path.split('/').pop() ?? 'team').replace(/\.json$/i, '');
    const name = normalizeTeamName(typeof r.name === 'string' ? r.name : fallbackName) || 'team';
    const isolation: TeamIsolation | undefined =
      r.isolation === 'worktree' ? 'worktree' : undefined;
    const missing: string[] = [];
    const candidates: AgentProfile[] = [];
    if (Array.isArray(r.profiles)) {
      // Tam profil listesi: önce normalize edilir (kimlik doğrulaması sonra).
      const norm = normalizeTeamSpec({
        profiles: r.profiles as AgentProfile[],
        ...(isolation ? { isolation } : {}),
      });
      if (norm) candidates.push(...norm.profiles);
    } else if (Array.isArray(r.agents)) {
      for (const item of r.agents) {
        const id = normalizeTeamName(typeof item === 'string' ? item : '');
        if (!id) continue;
        const found = agentById.get(id);
        if (found) candidates.push(found);
        else if (!missing.includes(id)) missing.push(id);
      }
    } else {
      errors.push(`${file.path}: "agents" or "profiles" is required`);
      continue;
    }
    const norm = normalizeTeamSpec({
      profiles: candidates,
      ...(isolation ? { isolation } : {}),
    });
    if (!norm) {
      errors.push(`${file.path}: no valid agents`);
      continue;
    }
    teams.push({
      name,
      path: file.path,
      isolation: norm.isolation,
      profiles: norm.profiles,
      missing,
    });
  }
  return { agents, teams, errors };
}

/**
 * Takım tanımını oturumun mevcut profilleriyle birleştirir: aynı kimlikli
 * profiller depo tanımıyla güncellenir, yeni kimlikler eklenir. `write`
 * yetkisi yalnız depo dosyasında açıkça `write: true` ise gelir; kullanıcı
 * onayı TeamPane'de "Kaydet" ile verilir.
 */
export function mergeRepoTeam(
  current: readonly AgentProfile[],
  def: RepoTeamDef,
  maxProfiles: number,
): TeamSpec | undefined {
  const byId = new Map<string, AgentProfile>();
  for (const p of current) byId.set(p.id, p);
  for (const p of def.profiles) {
    if (!byId.has(p.id) && byId.size >= maxProfiles) continue;
    byId.set(p.id, p);
  }
  return normalizeTeamSpec({
    profiles: [...byId.values()],
    ...(def.isolation && [...byId.values()].some((p) => p.write === true)
      ? { isolation: def.isolation }
      : {}),
  });
}

/** Tauri köprüsü: `.macrocode/agents` + `.macrocode/teams` dosyalarını okur. */
export async function listRepoTeamDefs(root: string): Promise<RepoDefFile[]> {
  if (!root) return [];
  try {
    if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) return [];
    const { invoke } = await import('@tauri-apps/api/core');
    const files = await invoke<RepoDefFile[]>('repo_team_defs', { root });
    return Array.isArray(files) ? files : [];
  } catch {
    return [];
  }
}
