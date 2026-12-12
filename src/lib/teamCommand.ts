/**
 * C1 — `/team` slash komutu (saf yardımcılar).
 *
 * Komut katmanı (`commands.ts`) React/store bağımlılığı taşımaz; bu modül de
 * öyle. `/team` ailesinin **söz dizimini** çözer ve sonucu satırlara çevirir;
 * store yazımı `CommandContext` üzerinden enjekte edilir.
 *
 * Desteklenen biçimler:
 * - `/team`                          → takımı listele
 * - `/team add <model> [--write] [--name X] [--scope a,b]`
 * - `/team remove <id>`
 * - `/team clear`
 * - `/team delegate <aşama>…`        → koordinatöre devretme istemi
 */
import type { AgentProfile, Provider, TeamSpec } from '../types';
import { MAX_TEAM_PROFILES } from './engine/team';

export type TeamCommand =
  | { kind: 'list' }
  | {
      kind: 'add';
      model: string;
      name?: string;
      write: boolean;
      scope: string[];
      mode?: AgentProfile['mode'];
    }
  | { kind: 'remove'; id: string }
  | { kind: 'clear' }
  | { kind: 'delegate'; task: string }
  | {
      kind: 'invalid';
      reason: 'usage' | 'unknownSub' | 'missingModel' | 'missingId' | 'missingTask';
    };

/** Takım içi kimlik üretimi (`TeamSetupModal` ile aynı kural). */
export function teamSlug(raw: string): string {
  const slug = raw
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24);
  return slug || 'agent';
}

/** Model kimliğinden kısa görünen ad (`claude-opus-5-5` → `Opus 5 5` yerine kimlik). */
function defaultAgentName(model: string): string {
  const tail = model.split('/').filter(Boolean).pop() ?? model;
  return tail.slice(0, 40) || 'agent';
}

/**
 * `/team …` argümanını çözer. `arg`, komut adından sonraki ham metindir.
 */
export function parseTeamCommand(arg: string): TeamCommand {
  const text = arg.trim();
  if (!text) return { kind: 'list' };
  const parts = text.split(/\s+/);
  const sub = (parts[0] ?? '').toLowerCase();
  const rest = parts.slice(1);

  if (sub === 'list' || sub === 'ls') return { kind: 'list' };
  if (sub === 'clear' || sub === 'reset') return { kind: 'clear' };

  if (sub === 'remove' || sub === 'rm') {
    const id = (rest[0] ?? '').trim();
    return id ? { kind: 'remove', id } : { kind: 'invalid', reason: 'missingId' };
  }

  if (sub === 'delegate') {
    const task = rest.join(' ').trim();
    return task ? { kind: 'delegate', task } : { kind: 'invalid', reason: 'missingTask' };
  }

  if (sub !== 'add') return { kind: 'invalid', reason: 'unknownSub' };

  let model = '';
  let name: string | undefined;
  let write = false;
  let mode: AgentProfile['mode'] | undefined;
  const scope: string[] = [];

  for (let i = 0; i < rest.length; i++) {
    const token = rest[i];
    if (token === '--write' || token === '-w') {
      write = true;
      continue;
    }
    if (token === '--read' || token === '-r') {
      write = false;
      continue;
    }
    if (token === '--name' || token === '-n') {
      name = (rest[i + 1] ?? '').trim() || undefined;
      i += 1;
      continue;
    }
    if (token === '--scope' || token === '-s') {
      // `--scope a,b` veya `--scope=a,b`
      const value = rest[i + 1] ?? '';
      if (value && !value.startsWith('-')) {
        scope.push(...value.split(','));
        i += 1;
      }
      continue;
    }
    if (token.startsWith('--scope=')) {
      scope.push(...token.slice('--scope='.length).split(','));
      continue;
    }
    if (token === '--plan' || token === '--ask') {
      mode = token === '--plan' ? 'plan' : 'ask';
      continue;
    }
    if (!token.startsWith('-') && !model) {
      model = token;
      continue;
    }
  }

  if (!model) return { kind: 'invalid', reason: 'missingModel' };
  return {
    kind: 'add',
    model,
    write,
    scope: scope.map((s) => s.trim()).filter(Boolean),
    ...(name ? { name } : {}),
    ...(mode ? { mode } : {}),
  };
}

/** Var olan takıma yeni profili ekler (kimlik çakışmasını çözer). */
export function buildProfileFromAdd(
  cmd: Extract<TeamCommand, { kind: 'add' }>,
  provider: Provider,
  existing: readonly AgentProfile[],
): AgentProfile {
  const used = new Set(existing.map((p) => p.id));
  const base = teamSlug(cmd.name ?? defaultAgentName(cmd.model));
  let id = base;
  let i = 2;
  while (used.has(id)) {
    id = `${base}-${i}`;
    i += 1;
  }
  const name = (cmd.name ?? defaultAgentName(cmd.model)).slice(0, 40);
  return {
    id,
    name,
    provider,
    model: cmd.model,
    // Yazma yetkisi modu belirler (normalizeTeamSpec ile aynı kural).
    mode: cmd.write ? 'build' : cmd.mode === 'plan' ? 'plan' : 'ask',
    ...(cmd.write ? { write: true } : {}),
    ...(cmd.write && cmd.scope.length > 0 ? { writePaths: cmd.scope } : {}),
  };
}

/** Takım listesi satırları (`/team`). */
export function describeTeam(team: TeamSpec | undefined): string[] {
  const profiles = team?.profiles ?? [];
  if (profiles.length === 0) return [];
  return profiles.map((p) => {
    const scope = p.writePaths?.length ? ` · scope: ${p.writePaths.join(', ')}` : '';
    return `${p.id} · ${p.name} · ${p.provider}/${p.model} · ${p.mode}${
      p.write ? ' · write' : ''
    }${scope}`;
  });
}

/** `/team add` sınır kontrolü (çağıran i18n mesajını seçer). */
export function canAddProfile(team: TeamSpec | undefined): boolean {
  return (team ? normalizeCount(team) : 0) < MAX_TEAM_PROFILES;
}

function normalizeCount(team: TeamSpec): number {
  return Array.isArray(team.profiles) ? team.profiles.length : 0;
}

/** `/team remove` sonrası takım (boşalırsa `null`). */
export function removeProfileFromTeam(team: TeamSpec | undefined, id: string): TeamSpec | null {
  const profiles = (team?.profiles ?? []).filter(
    (p) => p.id !== id.trim().toLowerCase() && p.id !== id.trim(),
  );
  return profiles.length > 0 ? { profiles } : null;
}

/**
 * `/team delegate …` → koordinatöre gönderilecek kullanıcı istemi.
 * Komut kendisi delegasyonu **başlatmaz**: agent döngüsü `delegate` aracını
 * kullanır, böylece onay/kilit/rapor yolları normal akıştan geçer.
 */
export function delegatePrompt(task: string): string {
  return `[TEAM DELEGATION] Delegate this work to your teammates with the \`delegate\` tool, then synthesize their reports into one answer. Task: ${task.trim()}`;
}
