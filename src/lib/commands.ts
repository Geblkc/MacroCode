import {
  isKnownModel,
  PROVIDER_IDS,
  getCapabilitiesForModel,
  getProviderForModel,
  migrateProviderModel,
  resolveModels,
  suggestProvider,
} from './providers';
import { sessionCost, formatCost } from './pricing';
import { canChangeAgentMode, isValidAgentMode, normalizeAgentMode } from './engine/agentModes';
import {
  commandPolicyDescKey,
  commandPolicyLabelKey,
  parseCommandPolicyArg,
} from './engine/commandPolicy';
import { normalizeTeamTasks } from './engine/teamTasks';
import type { CommandPolicy } from './engine/types';
import { normalizeScope } from './workspaceScope';
import {
  buildProfileFromAdd,
  canAddProfile,
  delegatePrompt,
  describeTeam,
  parseTeamCommand,
  removeProfileFromTeam,
} from './teamCommand';
import { redact } from './logger';
import { t, type TranslationKey } from './i18n/core';
import type {
  AgentMode,
  CustomModel,
  LineType,
  Message,
  ModelPrice,
  Provider,
  Session,
} from '../types';

export interface CommandLine {
  type: LineType;
  content: string;
  /** Grup başlığı gibi görsel olarak vurgulanacak satır. */
  emphasis?: boolean;
}

export interface CommandContext {
  getSession: () => Session | null;
  provider: () => Provider;
  model: () => string;
  createSession: () => void;
  clearView: () => void;
  resetSession: () => void;
  setProvider: (p: Provider) => void;
  setModel: (id: string) => void;
  setSystemPrompt: (text: string) => void;
  openSettings: () => void;
  /**
   * Oturumun yürürlükteki agent modu (`build` | `plan` | `ask`).
   * Verilmezse oturumdaki `agentMode` → `build` varsayılır.
   */
  agentMode?: () => AgentMode | undefined;
  /** Agent modunu değiştirir (`/mode`, `/build`, `/plan`, `/ask`). */
  setAgentMode?: (mode: AgentMode) => void;
  /**
   * Bekleyen onay sayısı. Mod değişimi bu sayı > 0 iken kapalıdır
   * (`canChangeAgentMode`) — onay kartı doğduğu moda aittir.
   */
  pendingApprovals?: () => number;
  /** Elle eklenen modeller (yoksa registry listesi kullanılır). */
  customModels?: () => CustomModel[];
  /** 1M token/USD fiyat tablosu (yoksa maliyet satırı çıkmaz). */
  prices?: () => Record<string, ModelPrice>;
  /**
   * Sağlayıcının API anahtarı var mı (yoksa modelleri listelenmez).
   * Verilmezse tüm sağlayıcılar görünür sayılır.
   */
  providerHasKey?: (p: Provider) => boolean;
  /**
   * C1 — oturumun takım tanımı (`/team`). `undefined` = takım yok.
   */
  team?: () => import('../types').TeamSpec | undefined;
  /** C1 — takımı yazar (`null` = takımı kaldır). */
  setTeam?: (team: import('../types').TeamSpec | null) => void;
  /** C1 — model kimliğinden sağlayıcı çözer (bilinmiyorsa `null`). */
  providerForModel?: (modelId: string) => Provider | null;
  /**
   * Global komut kademesi (`/permissions`). Verilmezse kademe bilinmiyor
   * sayılır: komut gösteremez ama yazabilir (setter varsa).
   */
  commandPolicy?: () => import('./engine/types').CommandPolicy;
  /** Komut kademesini değiştirir (global ayar — tüm oturumlar). */
  setCommandPolicy?: (policy: import('./engine/types').CommandPolicy) => void;
}

export interface CommandResult {
  handled: boolean;
  lines: CommandLine[];
  /** /export icin uretilen dosya icerigi; indirme isini App yapar. */
  exportText?: string;
  exportFilename?: string;
  exportMime?: string;
  /**
   * C1 — komut bir agent istemine dönüşüyorsa (`/team delegate …`) buraya
   * yazılır; App bunu normal mesaj gibi gönderir. Satır olarak basılmaz.
   */
  sendText?: string;
}

const VALID_PROVIDERS: Provider[] = [...PROVIDER_IDS];

/**
 * Slash komut tanımları — öneri popup'ı ve /help için TEK KAYNAK.
 * Sıra /help çıktısının sırasıdır; yeni komut buraya eklenir.
 */
export type CommandGroup = 'chat' | 'workspace' | 'git' | 'agent' | 'diag';

/** /help çıktısındaki grup sırası. */
export const COMMAND_GROUPS: CommandGroup[] = ['chat', 'workspace', 'git', 'agent', 'diag'];

const GROUP_LABEL_KEY: Record<CommandGroup, TranslationKey> = {
  chat: 'commands.help.group.chat',
  workspace: 'commands.help.group.workspace',
  git: 'commands.help.group.git',
  agent: 'commands.help.group.agent',
  diag: 'commands.help.group.diag',
};

export interface CommandSpec {
  /** Komut adı ('/' olmadan, küçük harf). */
  name: string;
  /** /help çıktısındaki grup (başlık satırı). */
  group: CommandGroup;
  /** Argüman ipucu (terminal söz dizimi: <...> zorunlu, [...] opsiyonel). */
  args?: string;
  /** Popup'taki kısa açıklama: i18n anahtarı (commands.desc.*). */
  descKey: TranslationKey;
  /** Parametreli açıklama (örn. /provider metnindeki {providers}). */
  descParams?: Record<string, string>;
  /**
   * true: argümansız gönderilmesi hata/durum metnine düşer
   * (örn. /provider <p>, /note <note>) → Enter yalnız tamamlar, göndermez.
   */
  requiresArg?: boolean;
}

export const COMMAND_SPECS: CommandSpec[] = [
  { name: 'help', group: 'chat', descKey: 'commands.desc.help' },
  { name: 'clear', group: 'chat', descKey: 'commands.desc.clear' },
  { name: 'reset', group: 'chat', descKey: 'commands.desc.reset' },
  { name: 'session', group: 'chat', descKey: 'commands.desc.session' },
  { name: 'model', group: 'chat', args: '[id]', descKey: 'commands.desc.model' },
  {
    name: 'provider',
    group: 'chat',
    args: '<p>',
    descKey: 'commands.desc.provider',
    descParams: { providers: PROVIDER_IDS.join('/') },
    requiresArg: true,
  },
  { name: 'key', group: 'chat', descKey: 'commands.desc.key' },
  { name: 'export', group: 'chat', args: '[md|json]', descKey: 'commands.desc.export' },
  { name: 'backup', group: 'chat', descKey: 'commands.desc.backup' },
  { name: 'copy', group: 'chat', args: '[md|json]', descKey: 'commands.desc.copy' },
  { name: 'tokens', group: 'chat', descKey: 'commands.desc.tokens' },
  { name: 'compact', group: 'chat', args: '[force]', descKey: 'commands.desc.compact' },
  { name: 'system', group: 'chat', args: '[text]', descKey: 'commands.desc.system' },
  { name: 'note', group: 'chat', args: '<note>', descKey: 'commands.desc.note', requiresArg: true },
  { name: 'root', group: 'workspace', args: '[yol|off]', descKey: 'commands.desc.root' },
  { name: 'files', group: 'workspace', descKey: 'commands.desc.files' },
  { name: 'apply', group: 'workspace', args: '[id]', descKey: 'commands.desc.apply' },
  { name: 'undo', group: 'workspace', args: '[id]', descKey: 'commands.desc.undo' },
  { name: 'snapshot', group: 'workspace', args: '[etiket]', descKey: 'commands.desc.snapshot' },
  { name: 'snapshots', group: 'workspace', descKey: 'commands.desc.snapshots' },
  { name: 'restore', group: 'workspace', args: '<id>', descKey: 'commands.desc.restore' },
  {
    name: 'snapshot-del',
    group: 'workspace',
    args: '<id>',
    descKey: 'commands.desc.snapshotDel',
  },
  { name: 'context', group: 'workspace', descKey: 'commands.desc.context' },
  {
    name: 'git',
    group: 'git',
    args: '[status|diff|log|branch|switch|add|commit|push|pull|fetch|init]',
    descKey: 'commands.desc.git',
  },
  { name: 'skill', group: 'agent', descKey: 'commands.desc.skill' },
  // Alt komutlu komut da düz spec olarak girilir: menüde "/skill refresh"
  // olarak görünür, seçilince aynı metin gönderilir (App.tsx dalları).
  { name: 'skill refresh', group: 'agent', descKey: 'commands.desc.skillRefresh' },
  { name: 'approval', group: 'agent', args: '[m]', descKey: 'commands.desc.approval' },
  {
    name: 'permissions',
    group: 'agent',
    args: '[off|readonly|ask|auto]',
    descKey: 'commands.desc.permissions',
  },
  { name: 'mode', group: 'agent', args: '[m]', descKey: 'commands.desc.mode' },
  { name: 'thinking', group: 'agent', args: '[level]', descKey: 'commands.desc.thinking' },
  { name: 'build', group: 'agent', descKey: 'commands.desc.build' },
  { name: 'plan', group: 'agent', descKey: 'commands.desc.plan' },
  { name: 'ask', group: 'agent', descKey: 'commands.desc.ask' },
  {
    name: 'team',
    group: 'agent',
    args: '[add|remove|clear|delegate]',
    descKey: 'commands.desc.team',
  },
  { name: 'log', group: 'diag', args: '[n]', descKey: 'commands.desc.log' },
  { name: 'report', group: 'diag', descKey: 'commands.desc.report' },
  { name: 'audit', group: 'diag', args: '[n]', descKey: 'commands.desc.audit' },
  { name: 'perf', group: 'diag', args: '[on|off|reset]', descKey: 'commands.desc.perf' },
  {
    name: 'update',
    group: 'diag',
    args: '[check|install|open|ignore]',
    descKey: 'commands.desc.update',
  },
];

/**
 * Slash önerisi filtresi: önce önek eşleşmesi, sonra içerme.
 * Girdi '/' ile gelsin gelmesin normalize edilir ('/mo' ve 'mo' aynıdır).
 */
export function filterCommands(query: string): CommandSpec[] {
  const q = query.trim().toLowerCase().replace(/^\//, '');
  const starts = COMMAND_SPECS.filter((c) => c.name.startsWith(q));
  if (!q) return starts;
  const rest = COMMAND_SPECS.filter((c) => !c.name.startsWith(q) && c.name.includes(q));
  return [...starts, ...rest];
}

/**
 * Yardım metni — COMMAND_SPECS'ten üretilir; satır anahtarı her komut için
 * `commands.help.<name>` kalıbına uyar (bütünlüğü slash.test.ts korur).
 */
function helpLines(): CommandLine[] {
  const lines: CommandLine[] = [{ type: 'sys', content: t('commands.help.header') }];
  for (const group of COMMAND_GROUPS) {
    const cmds = COMMAND_SPECS.filter((c) => c.group === group);
    if (cmds.length === 0) continue;
    lines.push({ type: 'sys', content: `— ${t(GROUP_LABEL_KEY[group])} —`, emphasis: true });
    for (const c of cmds) {
      const helpKey = `commands.help.${c.name}` as TranslationKey;
      lines.push({ type: 'sys', content: t(helpKey, c.descParams) });
      if (c.name === 'approval') {
        lines.push({ type: 'sys', content: t('commands.help.approvalModes') });
      }
      if (c.name === 'permissions') {
        lines.push({ type: 'sys', content: t('commands.help.permissionsLevels') });
      }
      if (c.name === 'compact') {
        lines.push({ type: 'sys', content: t('commands.help.compactForce') });
      }
      if (c.name === 'git') {
        lines.push({ type: 'sys', content: t('commands.help.gitSubcommands') });
      }
    }
  }
  return lines;
}

/** Karakter/4 yaklasik token sayimi. */
export function approxTokens(messages: Message[]): {
  input: number;
  output: number;
  total: number;
} {
  let input = 0;
  let output = 0;
  for (const m of messages) {
    const t = Math.ceil(m.content.length / 4);
    if (m.role === 'assistant') output += t;
    else input += t;
  }
  return { input, output, total: input + output };
}

/** Gercek usage olan mesajlarin toplami. */
export function realTokens(messages: Message[]): {
  input: number;
  output: number;
  reasoning: number;
  /** Faz 11: önbellekten okunan prompt tokenları. */
  cacheRead: number;
  /** Faz 11: önbelleğe yazılan prompt tokenları. */
  cacheWrite: number;
  total: number;
  withUsage: number;
} {
  let input = 0;
  let output = 0;
  let reasoning = 0;
  let cacheRead = 0;
  let cacheWrite = 0;
  let withUsage = 0;
  for (const m of messages) {
    if (m.tokens && (m.tokens.input > 0 || m.tokens.output > 0 || (m.tokens.reasoning ?? 0) > 0)) {
      input += m.tokens.input;
      output += m.tokens.output;
      reasoning += m.tokens.reasoning ?? 0;
      cacheRead += m.tokens.cacheRead ?? 0;
      cacheWrite += m.tokens.cacheWrite ?? 0;
      withUsage += 1;
    }
  }
  return {
    input,
    output,
    reasoning,
    cacheRead,
    cacheWrite,
    total: input + output + reasoning,
    withUsage,
  };
}

export function formatTokenCount(n: number): string {
  if (n >= 1000) {
    const k = n / 1000;
    return `${k >= 100 ? Math.round(k) : k.toFixed(1).replace(/\.0$/, '')}k`;
  }
  return `${n}`;
}

export function tokenSummaryLine(session: Session, prices?: Record<string, ModelPrice>): string {
  const real = realTokens(session.messages);
  const approx = approxTokens(session.messages);
  let cost = '';
  if (prices) {
    const { cost: c, priced } = sessionCost(session.messages, prices);
    if (priced > 0) {
      cost =
        t('tokens.cost', { cost: formatCost(c) }) +
        (priced < real.withUsage ? t('tokens.costPartial') : '');
    }
  }
  if (real.withUsage === 0) {
    return t('tokens.approx', {
      input: approx.input,
      output: approx.output,
      total: approx.total,
    });
  }
  const reason =
    real.reasoning > 0 ? t('tokens.reasoning', { amount: formatTokenCount(real.reasoning) }) : '';
  // Faz 11: önbellek kullanımı görünür (önbellek işe yarıyor mu?).
  const cache =
    real.cacheRead > 0 || real.cacheWrite > 0
      ? t('tokens.cache', {
          read: formatTokenCount(real.cacheRead),
          write: formatTokenCount(real.cacheWrite),
        })
      : '';
  const base = t('tokens.real', {
    input: formatTokenCount(real.input),
    output: formatTokenCount(real.output),
    reasoning: reason,
    total: formatTokenCount(real.total),
    withUsage: real.withUsage,
    messages: session.messages.length,
    cache,
  });
  if (real.withUsage < session.messages.length) {
    return `${base}${cost}${t('tokens.approxTotal', { total: approx.total })}`;
  }
  // Faz 4: oturum toplam maliyeti (reasoning dahil) son satırda görünür.
  return `${base}${cost}`;
}

function pad(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

function formatTime(ts: number): string {
  const d = new Date(ts);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatDate(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${formatTime(ts)}`;
}

function authorLabel(m: Message, session: Session): string {
  if (m.role === 'user') return t('export.authorUser');
  if (m.role === 'system') return t('export.authorSystem');
  return session.model || 'AI';
}

export function buildExportMarkdown(session: Session): string {
  const parts: string[] = [
    t('export.title'),
    t('export.date', { date: formatDate(Date.now()) }),
    t('export.model', { model: session.model }),
    t('export.messageCount', { count: session.messages.length }),
    '',
    '---',
    '',
  ];
  for (const m of session.messages) {
    parts.push(`**[${formatTime(m.timestamp)}] ${authorLabel(m, session)}:**`);
    parts.push(m.content);
    if (m.reasoning?.trim()) {
      parts.push(
        `<details><summary>${t('export.reasoning')}</summary>\n\n${m.reasoning}\n\n</details>`,
      );
    }
    if (m.images && m.images.length > 0) {
      parts.push(t('export.images', { count: m.images.length }));
    }
    parts.push('');
  }
  parts.push('---');
  parts.push(t('export.footer'));
  // L6/L7: Markdown dışa aktarımı da gizli değer kalıplarından arındırılır.
  return redactExport(parts.join('\n'));
}

export interface SessionBackup {
  app: 'macrocode';
  version: 1;
  exportedAt: number;
  session: Session;
}

/**
 * L6/L7 — dışa aktarılan metinlerde bilinen gizli değer kalıplarını maskele.
 *
 * Oturum içeriği kullanıcı mesajları, araç çıktıları veya MCP yanıtlarından
 * gelebilir; bir API anahtarı transkripte yapıştırıldıysa `/export`, `/backup`
 * ve `/copy` onu düz metin olarak diske/panoya taşımamalı. `redact` yalnızca
 * değer kalıplarını değiştirir; JSON/Markdown yapısı bozulmaz.
 */
function redactExport(text: string): string {
  return redact(text) as string;
}

/** Tek oturumun JSON yedegi (dosya icerigi). */
export function buildSessionBackup(session: Session): string {
  const backup: SessionBackup = {
    app: 'macrocode',
    version: 1,
    exportedAt: Date.now(),
    session,
  };
  // L6/L7: yedek dosyası da redaksiyondan geçer (parse edilebilirlik korunur).
  return redactExport(JSON.stringify(backup, null, 2));
}

function isValidMessage(m: unknown): m is Message {
  if (!m || typeof m !== 'object') return false;
  const v = m as Record<string, unknown>;
  return (
    typeof v.id === 'string' &&
    (v.role === 'user' || v.role === 'assistant' || v.role === 'system') &&
    typeof v.content === 'string' &&
    typeof v.timestamp === 'number'
  );
}

function normalizeSession(raw: unknown): Session {
  if (!raw || typeof raw !== 'object') throw new Error(t('errors.sessionObjectMissing'));
  const v = raw as Record<string, unknown>;
  if (typeof v.id !== 'string' || !Array.isArray(v.messages)) {
    throw new Error(t('errors.sessionInvalidShape'));
  }
  const messages = (v.messages as unknown[]).filter(isValidMessage);
  if (messages.length !== (v.messages as unknown[]).length) {
    throw new Error(t('errors.sessionCorruptMessages'));
  }
  const now = Date.now();
  const rawProvider = (VALID_PROVIDERS as string[]).includes(v.provider as string)
    ? (v.provider as Provider)
    : 'anthropic';
  const rawModel = typeof v.model === 'string' && v.model ? v.model : '';
  // P0-3: JSON yedekteki eski model ID'lerini güncel karşılığa taşı.
  const migrated = migrateProviderModel(rawProvider, rawModel);
  // Faz 12 B.6: kalıcı compaction özeti yedekle birlikte taşınır.
  const compaction =
    v.compaction && typeof v.compaction === 'object'
      ? (v.compaction as Session['compaction'])
      : undefined;
  // Ajan modu yedekle birlikte taşınır: plan/ask oturumu içe aktarınca
  // build'e düşmemeli (build modu yazma araçlarına izin verir).
  // Bölüm 9: değer normalize edilir (`'PLAN '` → `plan`); tanınmayan bir mod
  // güvenli tarafa (`plan`) çekilir, sessizce build'e düşmez.
  const agentMode: AgentMode | undefined = normalizeAgentMode(v.agentMode, 'plan');
  // Workspace kapsamı yedekle birlikte taşınır (ters eğik çizgi/sondaki ayraç
  // normalize edilir). Yedekte alan YOKSA kapsam uydurulmaz: içe aktarma
  // çağıranı (App) o oturumları mevcut klasöre damgalar — kullanıcı eylemiyle
  // belirlenir, burada sessizce bir klasöre kilitlenmez.
  const workspaceScope = normalizeScope(v.workspace as string | undefined);
  // Arşiv durumu yedekle birlikte taşınır; eski yedeklerde alan yoksa undefined.
  const deletedAt = typeof v.deletedAt === 'number' ? v.deletedAt : undefined;
  const teamTasks = normalizeTeamTasks(v.teamTasks);
  return {
    id: v.id,
    name: typeof v.name === 'string' && v.name ? v.name : t('errors.importSessionName'),
    createdAt: typeof v.createdAt === 'number' ? v.createdAt : now,
    updatedAt: typeof v.updatedAt === 'number' ? v.updatedAt : now,
    messages,
    provider: migrated.provider,
    model: migrated.model,
    systemPrompt: typeof v.systemPrompt === 'string' ? v.systemPrompt : '',
    ...(agentMode ? { agentMode } : {}),
    ...(teamTasks.length > 0 ? { teamTasks } : {}),
    ...(compaction ? { compaction } : {}),
    ...(workspaceScope ? { workspace: workspaceScope } : {}),
    ...(deletedAt !== undefined ? { deletedAt } : {}),
  };
}

/**
 * JSON yedegini Session dizisine cevirir. Tek zarf (`{session}`),
 * ham Session ve toplu zarf (`{sessions: [...]}`) kabul edilir.
 */
export function parseSessionBackup(text: string): Session[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(t('errors.invalidJson'));
  }
  if (parsed && typeof parsed === 'object') {
    const v = parsed as Record<string, unknown>;
    if (Array.isArray(v.sessions)) {
      if (v.sessions.length === 0) throw new Error(t('errors.backupEmpty'));
      return (v.sessions as unknown[]).map(normalizeSession);
    }
    if (v.session && typeof v.session === 'object') {
      return [normalizeSession(v.session)];
    }
  }
  return [normalizeSession(parsed)];
}

/**
 * `/mode` ailesinin yorumu — saf fonksiyon (App/store bağımlılığı yok).
 *
 * - `/mode` (argümansız) → `{ kind: 'show' }`
 * - `/mode build|plan|ask` → `{ kind: 'set', mode }`
 * - `/build`, `/plan`, `/ask` → `{ kind: 'set', mode }`
 * - geçersiz argüman → `{ kind: 'invalid' }`
 */
export function parseAgentModeCommand(
  cmd: string,
  arg: string,
): { kind: 'show' } | { kind: 'set'; mode: AgentMode } | { kind: 'invalid' } {
  const name = cmd.toLowerCase();
  const short = name.slice(1);
  if (name !== '/mode' && isValidAgentMode(short)) return { kind: 'set', mode: short };
  if (name !== '/mode') return { kind: 'invalid' };
  const value = arg.trim().toLowerCase();
  if (!value) return { kind: 'show' };
  return isValidAgentMode(value) ? { kind: 'set', mode: value } : { kind: 'invalid' };
}

/** Modun kullanıcıya gösterilen adı (i18n). */
export function agentModeLabel(mode: AgentMode): string {
  return t(mode === 'build' ? 'mode.build' : mode === 'plan' ? 'mode.plan' : 'mode.ask');
}

/** Komut kademesinin kullanıcıya gösterilen adı (UI rozetiyle aynı anahtar). */
export function commandPolicyLabel(policy: CommandPolicy): string {
  return t(commandPolicyLabelKey(policy));
}

export function handleSlashCommand(raw: string, ctx: CommandContext): CommandResult {
  if (!raw.startsWith('/')) return { handled: false, lines: [] };
  const space = raw.indexOf(' ');
  const cmd = (space === -1 ? raw : raw.slice(0, space)).toLowerCase();
  const arg = (space === -1 ? '' : raw.slice(space + 1)).trim();

  switch (cmd) {
    case '/help':
      return { handled: true, lines: helpLines() };

    case '/clear':
      ctx.clearView();
      return { handled: true, lines: [] };

    case '/reset': {
      const session = ctx.getSession();
      if (!session)
        return { handled: true, lines: [{ type: 'err', content: t('commands.noSession') }] };
      ctx.resetSession();
      return { handled: true, lines: [{ type: 'sys', content: t('commands.resetDone') }] };
    }

    case '/session':
      ctx.createSession();
      return { handled: true, lines: [{ type: 'sys', content: t('commands.sessionStarted') }] };

    case '/model': {
      const customs = ctx.customModels?.() ?? [];
      const hasKey = ctx.providerHasKey;
      if (!arg) {
        // Anahtar durumuna göre sağlayıcı başına model sayısı.
        const models = resolveModels(customs);
        const lines: CommandLine[] = [
          { type: 'sys', content: t('commands.activeModel', { model: ctx.model() }) },
        ];
        for (const p of PROVIDER_IDS) {
          const total = models.filter((m) => m.provider === p).length;
          if (total === 0) continue;
          const locked = hasKey ? !hasKey(p) : false;
          lines.push({
            type: locked ? 'warn' : 'sys',
            content: locked
              ? t('commands.providerModelsLocked', { provider: p, count: total })
              : t('commands.providerModels', { provider: p, count: total }),
          });
        }
        return { handled: true, lines };
      }
      ctx.setModel(arg);
      const lines: CommandLine[] = [
        { type: 'sys', content: t('commands.modelSet', { model: arg }) },
      ];
      if (!isKnownModel(arg, customs)) {
        lines.push({ type: 'warn', content: t('commands.modelUnknown') });
      } else {
        const caps = getCapabilitiesForModel(arg, customs);
        if (caps) {
          const tags = [
            caps.tools ? 'tools✓' : 'tools✗',
            caps.vision ? 'vision✓' : null,
            caps.reasoning ? 'reasoning✓' : null,
          ]
            .filter(Boolean)
            .join(' · ');
          if (tags) lines.push({ type: 'sys', content: t('commands.capabilities', { tags }) });
        }
        // Anahtar yoksa model seçilir ama uyarılır (liste kuralı burada da geçerli).
        const owner = getProviderForModel(arg, customs);
        if (owner && hasKey && !hasKey(owner)) {
          lines.push({ type: 'warn', content: t('commands.providerNoKey', { provider: owner }) });
        }
      }
      return { handled: true, lines };
    }

    case '/provider': {
      const p = arg.toLowerCase() as Provider;
      if (!VALID_PROVIDERS.includes(p)) {
        const suggestion = suggestProvider(arg);
        return {
          handled: true,
          lines: [
            {
              type: 'err',
              content: t('commands.unknownProvider', {
                providers: VALID_PROVIDERS.join('/'),
                suggestion: suggestion ? t('commands.didYouMean', { provider: suggestion }) : '',
              }),
            },
          ],
        };
      }
      ctx.setProvider(p);
      return {
        handled: true,
        lines: [{ type: 'sys', content: t('commands.providerSet', { provider: p }) }],
      };
    }

    case '/key':
      ctx.openSettings();
      return { handled: true, lines: [{ type: 'sys', content: t('commands.settingsOpened') }] };

    case '/export': {
      const session = ctx.getSession();
      if (!session)
        return { handled: true, lines: [{ type: 'err', content: t('commands.noSession') }] };
      if (session.messages.length === 0) {
        return { handled: true, lines: [{ type: 'warn', content: t('commands.exportEmpty') }] };
      }
      if (arg.toLowerCase() === 'json') {
        return {
          handled: true,
          lines: [{ type: 'sys', content: t('commands.jsonReady') }],
          exportText: buildSessionBackup(session),
          exportFilename: 'macrocode-session.json',
          exportMime: 'application/json;charset=utf-8',
        };
      }
      return {
        handled: true,
        lines: [{ type: 'sys', content: t('commands.markdownReady') }],
        exportText: buildExportMarkdown(session),
        exportFilename: 'macrocode-session.md',
        exportMime: 'text/markdown;charset=utf-8',
      };
    }

    case '/backup': {
      const session = ctx.getSession();
      if (!session)
        return { handled: true, lines: [{ type: 'err', content: t('commands.noSession') }] };
      if (session.messages.length === 0) {
        return { handled: true, lines: [{ type: 'warn', content: t('commands.backupEmpty') }] };
      }
      return {
        handled: true,
        lines: [{ type: 'sys', content: t('commands.jsonReady') }],
        exportText: buildSessionBackup(session),
        exportFilename: 'macrocode-session.json',
        exportMime: 'application/json;charset=utf-8',
      };
    }

    case '/tokens': {
      const session = ctx.getSession();
      if (!session)
        return { handled: true, lines: [{ type: 'err', content: t('commands.noSession') }] };
      return {
        handled: true,
        lines: [{ type: 'sys', content: tokenSummaryLine(session, ctx.prices?.()) }],
      };
    }

    case '/system': {
      if (!arg) {
        return { handled: true, lines: [{ type: 'sys', content: t('commands.systemUsage') }] };
      }
      ctx.setSystemPrompt(arg);
      return { handled: true, lines: [{ type: 'sys', content: t('commands.systemUpdated') }] };
    }

    // Bölüm 7: `/mode` ailesi artık burada — eskiden yalnızca App.tsx'te idi,
    // yani `handleSlashCommand` üzerinden gelen başka bir giriş noktası
    // "bilinmeyen komut" alıyordu ve mantık test edilmiyordu.
    case '/mode':
    case '/build':
    case '/plan':
    case '/ask': {
      const parsed = parseAgentModeCommand(cmd, arg);
      const current = ctx.agentMode?.() ?? ctx.getSession()?.agentMode ?? 'build';
      if (parsed.kind === 'invalid') {
        return { handled: true, lines: [{ type: 'err', content: t('commands.modeInvalid') }] };
      }
      if (parsed.kind === 'show') {
        return {
          handled: true,
          lines: [
            { type: 'sys', content: t('commands.modeCurrent', { mode: agentModeLabel(current) }) },
          ],
        };
      }
      if (!ctx.setAgentMode) {
        // Bağlam mod değişimini desteklemiyor: sessizce yutmak yerine söyle.
        return {
          handled: true,
          lines: [{ type: 'err', content: t('commands.modeUnavailable') }],
        };
      }
      // Bekleyen onay varken mod değişimi kapalıdır (onay kartı doğduğu moda
      // aittir). UI'daki `ModeSelector` ile aynı kapı: `canChangeAgentMode`.
      if (!canChangeAgentMode(ctx.pendingApprovals?.() ?? 0)) {
        return { handled: true, lines: [{ type: 'warn', content: t('commands.modeLocked') }] };
      }
      ctx.setAgentMode(parsed.mode);
      return {
        handled: true,
        lines: [
          { type: 'sys', content: t('commands.modeSet', { mode: agentModeLabel(parsed.mode) }) },
        ],
      };
    }

    // Komut çalıştırma kademesi (global ayar). `commandPolicy.ts` saf
    // yorumlayıcıyı taşır; store erişimi `CommandContext`'ten gelir.
    case '/permissions': {
      const parsed = parseCommandPolicyArg(arg);
      if (parsed.kind === 'invalid') {
        return {
          handled: true,
          lines: [{ type: 'err', content: t('commands.permissionsInvalid') }],
        };
      }
      if (parsed.kind === 'show') {
        const current = ctx.commandPolicy?.();
        if (!current) {
          return {
            handled: true,
            lines: [{ type: 'err', content: t('commands.permissionsUnavailable') }],
          };
        }
        return {
          handled: true,
          lines: [
            {
              type: 'sys',
              content: t('commands.permissionsCurrent', {
                level: commandPolicyLabel(current),
              }),
            },
            { type: 'sys', content: t(commandPolicyDescKey(current)) },
          ],
        };
      }
      if (!ctx.setCommandPolicy) {
        // Sessizce yutmak yerine "burada değiştirilemez" de.
        return {
          handled: true,
          lines: [{ type: 'err', content: t('commands.permissionsUnavailable') }],
        };
      }
      ctx.setCommandPolicy(parsed.policy);
      const lines: CommandLine[] = [
        {
          type: 'sys',
          content: t('commands.permissionsSet', { level: commandPolicyLabel(parsed.policy) }),
        },
      ];
      // Genişletme güvenlik açısından önemlidir: kullanıcı ne kabul ettiğini görsün.
      if (parsed.policy === 'auto-allowlist') {
        lines.push({ type: 'warn', content: t('commands.permissionsAutoWarn') });
      }
      // `full-access` en geniş kademe: allowlist tümüyle devre dışı.
      if (parsed.policy === 'full-access') {
        lines.push({ type: 'warn', content: t('commands.permissionsFullWarn') });
      }
      if (parsed.policy === 'off') {
        lines.push({ type: 'sys', content: t(commandPolicyDescKey(parsed.policy)) });
      }
      return { handled: true, lines };
    }

    // C1 — takım yönetimi. Komut katmanı saf kalır: takım okuma/yazma
    // `CommandContext` üzerinden enjekte edilir.
    case '/team': {
      const parsed = parseTeamCommand(arg);
      if (parsed.kind === 'invalid') {
        const key =
          parsed.reason === 'missingModel'
            ? 'commands.team.missingModel'
            : parsed.reason === 'missingId'
              ? 'commands.team.missingId'
              : parsed.reason === 'missingTask'
                ? 'commands.team.missingTask'
                : 'commands.team.usage';
        return { handled: true, lines: [{ type: 'err', content: t(key) }] };
      }
      if (parsed.kind === 'list') {
        const lines = describeTeam(ctx.team?.());
        if (lines.length === 0) {
          return { handled: true, lines: [{ type: 'sys', content: t('commands.team.empty') }] };
        }
        return {
          handled: true,
          lines: [
            { type: 'sys', content: t('commands.team.header', { count: lines.length }) },
            ...lines.map((content) => ({ type: 'sys' as const, content })),
          ],
        };
      }
      if (!ctx.setTeam) {
        return { handled: true, lines: [{ type: 'err', content: t('commands.teamUnavailable') }] };
      }
      if (parsed.kind === 'clear') {
        ctx.setTeam(null);
        return { handled: true, lines: [{ type: 'sys', content: t('commands.team.cleared') }] };
      }
      if (parsed.kind === 'remove') {
        const current = ctx.team?.();
        const next = removeProfileFromTeam(current, parsed.id);
        if (next === null && (current?.profiles.length ?? 0) === 0) {
          return { handled: true, lines: [{ type: 'err', content: t('commands.team.empty') }] };
        }
        if (next && next.profiles.length === (current?.profiles.length ?? 0)) {
          return {
            handled: true,
            lines: [{ type: 'err', content: t('commands.team.notFound', { id: parsed.id }) }],
          };
        }
        ctx.setTeam(next);
        return {
          handled: true,
          lines: [{ type: 'sys', content: t('commands.team.removed', { id: parsed.id }) }],
        };
      }
      if (parsed.kind === 'delegate') {
        // Delegasyonu komut başlatmaz: agent döngüsü `delegate` aracını
        // kullanır (onay/kilit/rapor yolları normal akıştan geçer).
        const session = ctx.getSession();
        if (!session) {
          return { handled: true, lines: [{ type: 'err', content: t('commands.noSession') }] };
        }
        return {
          handled: true,
          lines: [],
          sendText: delegatePrompt(parsed.task),
        };
      }
      const current = ctx.team?.();
      if (!canAddProfile(current)) {
        return { handled: true, lines: [{ type: 'err', content: t('commands.team.full') }] };
      }
      const provider =
        ctx.providerForModel?.(parsed.model) ?? (ctx.provider() as Provider | undefined);
      if (!provider) {
        return {
          handled: true,
          lines: [
            { type: 'err', content: t('commands.team.unknownModel', { model: parsed.model }) },
          ],
        };
      }
      const profile = buildProfileFromAdd(parsed, provider, current?.profiles ?? []);
      ctx.setTeam({ profiles: [...(current?.profiles ?? []), profile] });
      return {
        handled: true,
        lines: [
          {
            type: 'sys',
            content: t(profile.write ? 'commands.team.addedWrite' : 'commands.team.added', {
              id: profile.id,
              provider: profile.provider,
              model: profile.model,
            }),
          },
        ],
      };
    }

    default:
      return {
        handled: true,
        lines: [{ type: 'err', content: t('commands.unknownCommand', { command: cmd }) }],
      };
  }
}
