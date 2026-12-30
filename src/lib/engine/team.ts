/**
 * Faz 1 — aynı oturumda çoklu ajan (takım) çekirdeği.
 *
 * Tasarım sınırı: bu modül **saf**tır (React/store bağımlılığı yok). Ajanların
 * gerçek provider çağrıları `TeamDeps.runWorker` ile dışarıdan enjekte edilir;
 * böylece paralel delegasyon, görev doğrulama ve rapor biçimlendirme test
 * edilebilir kalır.
 *
 * Faz 1 kapsamı: worker'lar varsayılan olarak **salt-okunur** (`plan`/`ask`).
 * Faz 2: `write: true` profiller `build` modunda çalışır; yazma çağrıları
 * çalışma alanı yazma kilidiyle sıraya girer (`writeLock.ts`).
 *
 * A3: `isolation: 'worktree'` ise yazan worker'lar izole git worktree'lerde
 * koşar; değişiklikler dalda commit'lenir ve koordinatör `merge_worker`
 * (kullanıcı onaylı, atomic) ile birleştirir. Bkz. `teamWorktree.ts`.
 *
 * Yazma izninin onay moduyla ilişkisi (`workerWriteAllowed`):
 * - `auto-edit` → açık (onaysız yazma; esas kullanım).
 * - `manual` → açık. Koordinatörün `delegate` çağrısı bu modda **onay kartına**
 *   düşer (`policy.ts` `delegate` dalı) ve kullanıcı görev listesini + hedef
 *   dosyaları görüp onaylar. Yani kullanıcının onayı worker'ın yazma iznidir.
 *   (Önceden burada sert bir ret vardı: kullanıcı "kaydettim ama worker hata
 *   veriyor" durumuna düşüyordu.)
 * - `auto-read` → **kapalı**. Bu mod açıkça "salt-okunur keşif" modudur, yazma
 *   araçları orada zaten hiçbir ajanda çalışmaz (`policy.ts` B.7).
 */
import { teamBudgetExceededText, type TeamBudgetTracker } from './teamBudget';
import type { AgentProfile, AgentMode, Provider, TeamIsolation, TeamSpec } from '../../types';
import type { AgentEvent, ApprovalMode } from './types';
import type { AgentHistoryItem } from './agent';
import { PROVIDER_IDS } from '../providers';
import { getModePrompt, getSubagentPrompt, stripModePrompt } from './agentModes';
import { SUBAGENT_BLOCKED_TOOLS } from './subagent';
import { capSubagentResult } from './subagentContext';
import { isPathSafe } from './policy';
import { commandPolicyBlocksTool, DEFAULT_COMMAND_POLICY } from './commandPolicy';
import { isPathInWriteScope, normalizeWritePaths } from './writeScope';
import { isTeamBranch } from './teamWorktree';
import type { UsageLike, CommandPolicy } from './types';
import type {
  DelegationJournalEntry,
  DelegationJournalStore,
  JournalOutcome,
  JournalTask,
} from './delegationJournal';

/** Bir oturumda tanımlanabilecek azami worker sayısı. */
export const MAX_TEAM_PROFILES = 4;
/** Tek `delegate` çağrısında yürütülebilecek azami görev. */
export const MAX_DELEGATE_TASKS = 6;
/** Worker raporunun koordinatöre dönerkenki karakter sınırı (görev başına). */
export const TEAM_RESULT_MAX_CHARS = 4_000;

export interface TeamWorkerRequest {
  profile: AgentProfile;
  task: string;
  /**
   * A1 — görevin dosya niyeti (yalnız yazabilen worker'larda anlamlı).
   * Worker prompt'una kapsam notu olarak eklenir.
   */
  files?: string[];
  /**
   * Etkin yazma kapsamı: yazma görevlerinde `task.files` (profilin
   * `writePaths` sınırıyla doğrulanmış) araç kapısına zorunlu kapsam olarak
   * geçirilir. Böylece onay kartındaki dosya listesi gerçek bir sınırdır.
   */
  writePaths?: string[];
  /** Koordinatörün o anki geçmişi; worker kendi bütçesine göre kırpar. */
  history: AgentHistoryItem[];
  /** Koordinatör iptal edilirse worker da iptal olur. */
  signal?: AbortSignal;
  /** A3 — bu koşunun izolasyon stratejisi (varsayılan `shared`). */
  isolation?: TeamIsolation;
  /** A3 — worktree modunda worker'ın dalı (rapor/merge için). */
  branch?: string;
  /** A3 — worktree modunda izole çalışma kökü (mutlak yol). */
  worktreePath?: string;
  /**
   * Kalıcı delegasyon günlüğünden worker kurtarma: onay beklerken serileştirilen
   * run durumu + korunması gereken run kimliği/worktree bilgisi.
   */
  resume?: {
    runId: string;
    runState: string;
    branch?: string;
    worktreePath?: string;
  };
  /**
   * Worker'ın kalıcı durumu değiştiğinde (başladı / onay bekliyor / devam etti)
   * günlüğe yazılmak üzere bildirilir. `runState` yalnız güvenli duraklama
   * noktasında (onay beklerken) verilir; devam edince temizlenir.
   */
  onState?: (state: {
    runId: string;
    runState?: string;
    branch?: string;
    worktreePath?: string;
  }) => void;
}

/** A3 — worktree koşusunun merge'e hazır özeti. */
export interface TeamWorkerWorktree {
  branch: string;
  path: string;
  /** Değişiklikler dalda commit'lendi mi? */
  committed: boolean;
  commitSha?: string;
  fileCount?: number;
  insertions?: number;
  deletions?: number;
  /** Görev kapsamı (`files`) dışında değişen dosyalar (uyarı olarak rapora düşer). */
  outOfScope?: string[];
}

export interface TeamWorkerResult {
  text: string;
  steps: number;
  error?: string;
  /** A3 — worktree modunda koşu özeti (merge adımı için dal bilgisi). */
  worktree?: TeamWorkerWorktree;
  /** Worker koşusunun token kullanımı (rapor satırında lead'e bildirilir). */
  usage?: UsageLike;
}

/** A3 — `merge_worker` köprüsünün yapısal sonucu (git katmanından bağımsız). */
export interface TeamMergeOutcome {
  status: 'merged' | 'already-merged' | 'conflict' | 'dirty' | 'error';
  message?: string;
  commitSha?: string | null;
  conflictedFiles?: string[];
  fileCount?: number;
  insertions?: number;
  deletions?: number;
}

/**
 * UI/engine köprüsü: worker'ı gerçekten çalıştıran taraf (`useAgent`) sağlar.
 * `profiles` doğrulanmış takım listesidir (lead dahil değildir).
 */
export interface TeamDeps {
  profiles: AgentProfile[];
  runWorker: (req: TeamWorkerRequest) => Promise<TeamWorkerResult>;
  /** A3 — yazma izolasyonu (varsayılan `shared`). */
  isolation?: TeamIsolation;
  /** A3 — atomik dal merge'i; yalnızca worktree modunda ve onaylı tiplenir. */
  mergeWorker?: (branch: string, signal?: AbortSignal) => Promise<TeamMergeOutcome>;
  /**
   * Onaylı doğrulama turları sayacı (lead run'ı boyunca paylaşılır).
   * Verilmezse motor sayacı zorlamaz (geriye uyumluluk); `useAgent` her
   * lead koşusunda taze bir `{ used: 0 }` geçirir.
   */
  verifierRounds?: { used: number };
  /**
   * D1 — kalıcı delegasyon günlüğü. Verilirse `executeDelegation` bağlamındaki
   * `callId` ile görev/sonuç/worker durumları kaydedilir; aynı çağrı yeniden
   * sürüldüğünde tamamlanan görevler atlanır, onay bekleyen worker sürer.
   */
  journal?: DelegationJournalStore;
  /** P1: takım bütçe tavanı sayacı; aşıldıysa yeni worker koşturulmaz. */
  budget?: TeamBudgetTracker;
}

/** A3 — worktree modunda eşzamanlı izole worker üst sınırı (disk/IO koruması). */
export const MAX_CONCURRENT_WORKTREES = 3;
/**
 * Aynı sağlayıcıya eşzamanlı worker isteği üst sınırı (kota/429 koruması).
 * Farklı sağlayıcılar birbirini beklemez.
 */
export const MAX_CONCURRENT_PER_PROVIDER = 3;
/** Prompt'taki "en fazla 2 doğrulama turu" kuralının motor tarafı sınırı. */
export const MAX_VERIFIER_ROUNDS = 2;
/** Bir worker koşusunun duvar saati üst sınırı (ms). */
export const TEAM_WORKER_TIMEOUT_MS = 5 * 60_000;

/**
 * Eşzamanlılık kapısı (sayaç + FIFO bekleyenler).
 *
 * Slot **doğrudan devredilir**: `release` bekleyen varsa sayacı azaltmaz,
 * sahipliği ona devreder; bekleyen de `acquire` dönüşünde sayacı artırmaz.
 * Aksi halde (sayaç azalt → waiter'ı uyandır → o microtask'ta artır) araya
 * giren yeni bir `acquire` sınırı 1 aşabilir.
 */
export function createSlotLimiter(limit: number): {
  acquire: () => Promise<void>;
  release: () => void;
  /** Test/teşhis: şu an tutulan slot sayısı. */
  active: () => number;
} {
  let active = 0;
  const waiters: Array<() => void> = [];
  return {
    async acquire(): Promise<void> {
      if (active < limit) {
        active++;
        return;
      }
      // Sayaç burada artırılmaz — `release` sahipliği devreder.
      await new Promise<void>((resolve) => waiters.push(resolve));
    },
    release(): void {
      const waiter = waiters.shift();
      if (waiter) {
        waiter();
        return;
      }
      if (active > 0) active--;
    },
    active: () => active,
  };
}

export interface DelegateTask {
  agentId: string;
  task: string;
  /**
   * A1 — görevin yazacağı dosyalar (workspace-göreli, normalize edilmiş).
   * Yalnız **yazabilen** worker'larda çakışma kontrolüne girer; salt-okunur
   * görevlerde bilgi amaçlı taşınır.
   */
  files?: string[];
}

export interface DelegateOutcome {
  task: DelegateTask;
  profile: AgentProfile | null;
  ok: boolean;
  text: string;
  steps: number;
  /** A3 — worktree koşusunun dal özeti (varsa rapor satırına işlenir). */
  worktree?: TeamWorkerWorktree;
  /** Koşunun duvar saati süresi (ms) — rapor satırında gösterilir. */
  durationMs?: number;
  /** Worker token kullanımı — rapor satırında gösterilir. */
  usage?: UsageLike;
}

/** Profil kimliği karşılaştırması: büyük/küçük harf duyarsız, kırpılmış. */
export function normalizeAgentId(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .toLowerCase();
}

function asProvider(raw: unknown): Provider | null {
  const value = String(raw ?? '')
    .trim()
    .toLowerCase();
  return (PROVIDER_IDS as string[]).includes(value) ? (value as Provider) : null;
}

/**
 * Kalıcı/kullanıcı girdisinden gelen takım tanımını güvenli hale getirir.
 *
 * - Bozuk/eksik profiller atılır (kayıt elle bozulmuş olabilir).
 * - Kimlikler tekilleştirilir (ilk kazanır).
 * - Worker modu `plan`/`ask` dışına çıkamaz — Faz 1 salt-okunur garantisi.
 * - Geçerli profil yoksa `undefined` döner (oturum tek ajan gibi çalışır).
 */
export function normalizeTeamSpec(
  spec: TeamSpec | null | undefined,
  opts: { maxProfiles?: number } = {},
): TeamSpec | undefined {
  if (!spec || !Array.isArray(spec.profiles)) return undefined;
  const max = Math.max(1, opts.maxProfiles ?? MAX_TEAM_PROFILES);
  const seen = new Set<string>();
  let verifierSeen = false;
  const profiles: AgentProfile[] = [];
  for (const raw of spec.profiles) {
    if (!raw || typeof raw !== 'object') continue;
    const id = normalizeAgentId((raw as AgentProfile).id);
    if (!id || seen.has(id)) continue;
    const acpRaw = String((raw as AgentProfile).acpAgentId ?? '').trim();
    const acpAgentId = acpRaw ? normalizeAgentId(acpRaw) : '';
    const provider = asProvider((raw as AgentProfile).provider) ?? (acpAgentId ? 'openai' : null);
    const acpModel = acpAgentId ? `acp:${acpAgentId}` : '';
    const model = String((raw as AgentProfile).model ?? '').trim() || acpModel;
    if (!provider || !model) continue;
    const name = String((raw as AgentProfile).name ?? '').trim() || id;
    // Rol: takımda en fazla bir verifier; verifier salt-okunura zorlanır
    // (write/writePaths düşer, build modu ask'e iner) — doğrulayıcı yazarsa
    // kendi denetlediği işi değiştirme riski doğar.
    const isVerifier = (raw as AgentProfile).role === 'verifier' && !verifierSeen;
    if (isVerifier) verifierSeen = true;
    // Faz 2: yalnızca açıkça `write: true` olan profil yazabilir. Yazma
    // olmadan `build` modu kabul edilmez (eski/bozuk kayıt güvenli tarafa düşer).
    // P1: ACP worker'ı salt-okunur — yazma yetkisi ACP host onayına kalmaz.
    const write = !isVerifier && !acpAgentId && (raw as AgentProfile).write === true;
    const requested = (raw as AgentProfile).mode;
    const mode: AgentProfile['mode'] = write ? 'build' : requested === 'plan' ? 'plan' : 'ask';
    const systemPrompt = String((raw as AgentProfile).systemPrompt ?? '').trim();
    // A2: yazma kapsamı — yalnız yazabilen profilde anlamlı; güvensiz yollar atılır.
    const writePaths = write ? normalizeWritePaths((raw as AgentProfile).writePaths) : undefined;
    seen.add(id);
    profiles.push({
      id,
      name: name.slice(0, 40),
      provider,
      model,
      mode,
      ...(isVerifier ? { role: 'verifier' as const } : {}),
      ...(write ? { write: true } : {}),
      ...(writePaths ? { writePaths } : {}),
      ...(acpAgentId ? { acpAgentId } : {}),
      ...(systemPrompt ? { systemPrompt } : {}),
    });
    if (profiles.length >= max) break;
  }
  if (profiles.length === 0) return undefined;
  // A3: izolasyon yalnız yazan profil varken anlamlıdır; yoksa shared'a düşer.
  const isolation: TeamIsolation | undefined =
    spec.isolation === 'worktree' && profiles.some((p) => p.write === true)
      ? 'worktree'
      : undefined;
  return { profiles, ...(isolation ? { isolation } : {}) };
}

/** Takım tanımından worker profillerini döndürür (lead ayrıdır). */
export function workerProfiles(spec: TeamSpec | null | undefined): AgentProfile[] {
  return normalizeTeamSpec(spec)?.profiles ?? [];
}

/** Takımın doğrulayıcı profili (varsa; normalize sonrası en fazla bir tane). */
export function verifierProfile(profiles: readonly AgentProfile[]): AgentProfile | undefined {
  return profiles.find((p) => p.role === 'verifier');
}

/** Takım tanımından etkin izolasyonu döndürür (varsayılan `shared`). */
export function teamIsolationOf(spec: TeamSpec | null | undefined): TeamIsolation {
  return normalizeTeamSpec(spec)?.isolation === 'worktree' ? 'worktree' : 'shared';
}

/**
 * Modele verilecek takım listesi. Boşsa boş dize döner (prompt'a eklenmez).
 */
export function teamRosterPrompt(
  profiles: readonly AgentProfile[],
  isolation: TeamIsolation = 'shared',
): string {
  if (profiles.length === 0) return '';
  const writable = profiles.some((p) => p.write);
  const worktree = isolation === 'worktree' && writable;
  const verifier = verifierProfile(profiles);
  const lines = profiles.map(
    (p) =>
      `- id "${p.id}" — ${p.name} (${p.acpAgentId ? `ACP:${p.acpAgentId}` : `${p.provider}/${p.model}`}, ${p.mode}, ${
        p.role === 'verifier' ? 'VERIFIER, read-only reviewer' : p.write ? 'CAN WRITE' : 'read-only'
      })${p.write && p.writePaths?.length ? `, scope: ${p.writePaths.join(', ')}` : ''}`,
  );
  return [
    '[TEAM] You can delegate self-contained tasks to these teammates with the `delegate` tool:',
    ...lines,
    writable
      ? worktree
        ? "Workers marked CAN WRITE run in isolated git worktrees on their own branches; their changes are committed there and are NOT in this workspace yet. Two write tasks may target the same file — they run in parallel in separate copies. After each delegation report, review the branch diff summary and merge finished branches with the `merge_worker` tool (each merge needs the user's approval; a conflicting merge aborts atomically and touches nothing)."
        : 'Workers marked CAN WRITE may modify files in the workspace. Writes to the same file are serialized by a per-file workspace lock and stale patches are rejected; give each writable worker a disjoint file scope so edits do not conflict.'
      : 'Workers are read-only: they cannot write, edit, or execute. Each returns one compact report.',
    'Read-only tasks run in parallel; writes to the same file are serialized.',
    writable
      ? worktree
        ? 'For write tasks you MUST pass `files` (workspace-relative paths) — a write task without `files` is rejected. Overlapping files are allowed across worktree workers, but prefer disjoint scopes when the work splits cleanly; merge branches only after reading their diff summary, one at a time.'
        : 'For write tasks you MUST pass `files` (workspace-relative paths) — a write task without `files` is rejected. Two write tasks targeting the same file (in one call or across concurrent calls) are rejected — split them across calls instead.'
      : '',
    verifier
      ? '[ORCHESTRATION] For substantial tasks follow this loop: (1) split the work and delegate it; ' +
        `(2) delegate a review task to the verifier "${verifier.id}" — include the user's original request, the acceptance criteria, the changed files, and the worker reports; the verifier reads the files itself and reports findings, it does not trust the reports blindly; ` +
        '(3) address the findings yourself or with a fix delegation, then re-verify at most once more (max 2 verification rounds); ' +
        '(4) finish by running the relevant tests yourself and summarizing.'
      : '[ORCHESTRATION] You remain responsible for verifying delegated results yourself: read the changed files, run the relevant tests, and delegate fixes when needed before your final answer.',
    'Use delegation for broad independent work. You remain responsible for the final synthesis.',
  ].join('\n');
}

/** Worker için system prompt: koordinatörün mod bloğu çıkarılır. */
export function buildWorkerSystemPrompt(
  profile: AgentProfile,
  baseSystemPrompt: string | undefined,
  /** A1 — `delegate` çağrısındaki dosya niyeti (yazma kapsamı notu). */
  files?: readonly string[],
  /**
   * Worker'ın bu koşuda gerçekten yazabildiği mi (onay modu `auto-read` ise
   * `false`). Verilmezse profilin kendi modundan türetilir — eski çağıranlar
   * bozulmaz.
   */
  writableOverride?: boolean,
  /**
   * A3 — worktree modunda bu koşunun dalı. Verilirse worker'a izole kopyada
   * çalıştığı ve değişikliklerinin dalda commit'lenip koordinatörce
   * birleştirileceği söylenir.
   */
  worktreeBranch?: string,
): string {
  const writable = writableOverride ?? (profile.write === true && profile.mode === 'build');
  return [
    stripModePrompt(baseSystemPrompt),
    writable ? getModePrompt('build') : getSubagentPrompt(),
    `[TEAM AGENT: ${profile.name} (${profile.id})]`,
    profile.role === 'verifier'
      ? "[VERIFIER] You review other agents' work; you never modify files. " +
        'Do not trust worker reports blindly — read the changed files yourself and check them against the original request and acceptance criteria in your task. ' +
        'Report findings grouped by severity (blocking / should-fix / minor) with concrete file references; say explicitly when no blocking findings remain.'
      : '',
    writable
      ? worktreeBranch
        ? '[WRITE WORKER] You may create/edit files for your assigned task only. ' +
          `You are working in an isolated git worktree copy on branch "${worktreeBranch}"; ` +
          'your changes will be committed there and merged by the coordinator later — do not commit or merge yourself. ' +
          'Never revert or rewrite files outside your task scope; report what you changed.'
        : '[WRITE WORKER] You may create/edit files for your assigned task only. ' +
          'Writes to the same file are serialized with other agents by a workspace lock. ' +
          'Never revert or rewrite files outside your task scope; report what you changed.'
      : '',
    writable ? workerScopePrompt(files) : '',
    writable
      ? 'Commands that need approval (`exec`) are shown to the user as a request in your name; ' +
        'wait for the decision — if rejected, adjust your plan instead of retrying the same command. ' +
        'Never assume a command ran until its tool result arrives.'
      : '',
    profile.writePaths && profile.writePaths.length > 0
      ? `[WRITE PATHS] Hard limit for this agent: ${profile.writePaths.join(', ')}`
      : '',
    profile.systemPrompt ?? '',
  ]
    .filter(Boolean)
    .join('\n')
    .trim();
}

/**
 * A1 — yazma görevinin dosya kapsamı prompt'u.
 *
 * Koordinatör `files` verdiyse worker'a hangi dosyalarla sınırlı olduğu açıkça
 * söylenir: model kapsam dışına çıkmayı denemez, denerse `writePaths` kapısı
 * (A2) reddeder. `files` yoksa boş dize (prompt'a eklenmez).
 */
export function workerScopePrompt(files: readonly string[] | undefined): string {
  if (!files || files.length === 0) return '';
  return [
    '[TASK SCOPE] Only these workspace files belong to your task:',
    ...files.map((f) => `- ${f}`),
    'Do not modify any other file. If the task cannot be completed within this scope, report it instead of writing outside it.',
  ].join('\n');
}

/**
 * Faz 2 — worker'ın araç yasağı.
 *
 * Yazabilen worker yazma araçlarını alır; yine de özyineleme (`subagent`,
 * `delegate`, `merge_worker`), planlama (`plan`, `todo`) ve MCP (`mcp:*`)
 * kapalıdır: MCP araçları worker'ın onay kapsamı dışında yan etki yapabilir.
 *
 * **B1 — run-scoped onay (önceki daraltmanın yerini alır).** Worker'ın onay
 * gerektiren çağrısı artık kendi run'ına bağlı bir karta düşer
 * (`workerApprovals.ts`); bu yüzden `exec` yazabilen worker'da açıktır:
 *
 * - `exec` `policy.ts` kurallarından geçer; onay gerektiren komut
 *   `needs-approval` olur, kart worker'ın adıyla görünür ve karar yalnız o
 *   worker'ın `resolve`'una gider. Onaylanan komut worker'ın kökünde (worktree
 *   modunda izole kopyada) koşar; sert kilitler ve komut kademesi aynen geçer.
 * - `exec_readonly` güvenli inceleme komutları için serbesttir.
 * - UI'a bağlanamayan çalıştırmalarda worker `workerApprovalNotice` ile dürüstçe
 *   durur (kart gösterilemezse sessizce beklemez).
 * - Salt-okunur worker'lar `plan`/`ask` modunda zaten `exec` şeması almaz
 *   (`SUBAGENT_BLOCKED_TOOLS` ikinci savunma hattıdır).
 */
export function workerBlockedTools(
  write: boolean,
  commandPolicy: CommandPolicy = DEFAULT_COMMAND_POLICY,
): string[] {
  const base = !write
    ? // A3: `merge_worker` yalnız koordinatörde — worker dal birleştiremez.
      [...SUBAGENT_BLOCKED_TOOLS, 'delegate', 'team_task', 'merge_worker']
    : // `exec` worker'a açıktır: `policy` onay gerektiren komutu
      // `needs-approval`e düşürür ve `useAgent` bunu worker'ın **kendi run'ına**
      // bağlı onay kartına yazar (run-scoped onay kuyruğu; `workerApprovals.ts`).
      // Onaylanan komut worker'ın kökünde (worktree modunda izole kopyada) koşar.
      ['subagent', 'delegate', 'team_task', 'merge_worker', 'plan', 'todo', 'mcp:*'];
  // Komut kademesi: `off` → hiçbir komut aracı, `readonly` → yalnız güvenli
  // inceleme. Şemadan da düşer ki worker görünmeyen aracı çağırıp adım yakmasın
  // (ikinci savunma: `decideTool` her çağrıda kademeyi yine denetler).
  if (commandPolicyBlocksTool(commandPolicy, 'exec_readonly')) base.push('exec_readonly');
  return base;
}

/**
 * B1 — onay gerektiren bir çağrı worker'da düştüğünde kullanıcıya/modele
 * dönen **eyleme dönük** metin (run-scoped onay akışı kurulamadığında yedek).
 *
 * Normal yolda worker onayı kendi kartına düşer (`useAgent` worker döngüsü +
 * `workerApprovals.ts`). UI'a bağlanamayan bir çalıştırma (ör. başsız
 * çağıran) bu metinle dürüstçe durur: kim istedi, hangi araç.
 */
export function workerApprovalNotice(agentName: string, tools: readonly string[] = []): string {
  const list = tools.length > 0 ? ` (${tools.join(', ')})` : '';
  return (
    `worker "${agentName}" needed user approval for ${list || 'a tool call'}, but workers ` +
    'cannot ask for approval. Report the command to the coordinator so it runs it.'
  );
}

/** Worker'ın çalışma modu (`toolsMode`): yazma yoksa `ask`/`plan`, varsa `build`. */
export function workerToolsMode(profile: AgentProfile): AgentMode {
  // Verifier asla yazamaz — normalize atlanmış kayıtta bile build'e çıkmaz.
  if (profile.role === 'verifier') return profile.mode === 'build' ? 'ask' : profile.mode;
  return profile.write === true ? 'build' : profile.mode;
}

/**
 * Bu profilin yazma yetkisi verilen onay modunda gerçekten çalışıp
 * çalışamayacağı.
 *
 * `auto-read` salt-okunur keşif modudur: yazma hiçbir ajanda çalışmaz, bu
 * yüzden yazabilen bir worker orada **sessizce** salt-okunura düşer
 * (`workerToolsMode` yerine `ask` kullanılır). `manual` ve `auto-edit`
 * modlarında yazma açıktır — `manual` modda koordinatörün `delegate`
 * çağrısı onay kartına düşer ve kullanıcının onayı yazma izni sayılır
 * (`policy.ts` `delegate` dalı).
 */
export function workerWriteAllowed(profile: AgentProfile, approvalMode: ApprovalMode): boolean {
  if (profile.role === 'verifier') return false;
  if (profile.write !== true) return false;
  return approvalMode !== 'auto-read';
}

/**
 * Worker'ın o anki onay moduna göre **etkin** çalışma modu.
 *
 * Yazma izni olmayan profiller kendi modlarında (`ask`/`plan`) kalır. Yazma
 * izni verilmiş bir profil `auto-read` modunda `build` modalinde çalışırsa
 * yazma araçları `policy` tarafından reddedilir; bunu modelin keşfetmesi
 * yerine burada `ask`e indiriyoruz (prompt ile sunulan araç seti tutarlı
 * olsun).
 */
export function workerEffectiveMode(profile: AgentProfile, approvalMode: ApprovalMode): AgentMode {
  const mode = workerToolsMode(profile);
  if (mode === 'build' && !workerWriteAllowed(profile, approvalMode)) return 'ask';
  return mode;
}

/**
 * Worker koşusuna verilecek **onay modu**.
 *
 * `manual` modda `delegate` çağrısı **zaten** onay kartına düşer ve kart görev
 * listesini + hedef dosyaları gösterir (`approvalDetail.ts`). Kullanıcı planı
 * onayladığında yazabilen worker'ın yazmaları da onaylanmış sayılır → worker
 * `auto-edit` ile başlar. Diğer modlar olduğu gibi geçer (`auto-read` zaten
 * yazmaz, `auto-edit` onaysız yazar). Komut çalıştırma bu moddan bağımsız
 * olarak `exec` kademesine göre ayrıca onay kartına düşebilir; o kart worker'ın
 * kendi run'ına bağlanır.
 */
export function workerApprovalMode(
  profile: AgentProfile,
  approvalMode: ApprovalMode,
): ApprovalMode {
  if (approvalMode === 'manual' && workerWriteAllowed(profile, approvalMode)) return 'auto-edit';
  return approvalMode;
}

/**
 * `delegate` argümanlarını doğrular.
 *
 * Hata durumunda geçerli görevler yine döner; hatalar modele tek bir raporda
 * bildirilir (tüm çağrıyı düşürmek yerine kısmi ilerleme korunur).
 */
/** A1 — bir yazma görevinin dosya kümesi; `files` boşsa `null` (kapsam bilinmiyor). */
export function taskFileSet(task: DelegateTask): Set<string> | null {
  const files = task.files;
  if (!files || files.length === 0) return null;
  return new Set(files);
}

/**
 * Çağrılar/oturumlar arası aktif yazma kapsamı kaydı.
 *
 * Aynı `delegate` çağrısı içindeki çakışma `parseDelegateTasks` içinde
 * reddedilir; bu kayıt ise **başka bir çağrının** (başka oturumun bile)
 * hâlâ koşan yazma görevlerinin dosyalarını tutar — yeni çağrı parse
 * edilirken orayla çakışan yazma görevi de reddedilir. Kayıt `runDelegation`
 * tarafından görev süresince tutulur, bitince bırakılır.
 */
const activeTaskFileScopes = new Map<string, number>();

/** Dosyaları aktif kapsama ekler; döndürülen fonksiyon idempotent bırakır. */
export function registerTaskFileScopes(files: readonly string[]): () => void {
  for (const f of files) activeTaskFileScopes.set(f, (activeTaskFileScopes.get(f) ?? 0) + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    for (const f of files) {
      const n = (activeTaskFileScopes.get(f) ?? 0) - 1;
      if (n <= 0) activeTaskFileScopes.delete(f);
      else activeTaskFileScopes.set(f, n);
    }
  };
}

/** Şu an aktif yazma kapsamındaki dosyalar (sıralı; test/teşhis için). */
export function getActiveTaskFileScopes(): string[] {
  return [...activeTaskFileScopes.keys()].sort();
}

/** Test/oturum kapanışı: aktif kapsam kaydını temizler. */
export function clearActiveTaskFileScopes(): void {
  activeTaskFileScopes.clear();
}

/** A1 — iki görevin dosya kümeleri kesişiyor mu? (boş küme = bilinmiyor → kesişmez) */
export function tasksConflict(a: DelegateTask, b: DelegateTask): boolean {
  const left = taskFileSet(a);
  const right = taskFileSet(b);
  if (!left || !right) return false;
  for (const file of left) if (right.has(file)) return true;
  return false;
}

/**
 * A1 — `delegate` argümanlarındaki `files` alanını güvenli biçimde okur.
 *
 * Yol güvenliği `policy.isPathSafe` ile aynıdır (`..`, mutlak yol, `.git` gibi
 * bloklu dizinler reddedilir). Geçersiz yol **görevi düşürmez**: yalnız o yol
 * atılır ve modele tek raporda bildirilir — kısmi ilerleme korunur.
 */
function parseTaskFiles(raw: unknown, agentId: string, errors: string[]): string[] | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!Array.isArray(raw)) {
    errors.push(`delegate: task.files for "${agentId}" must be an array of workspace paths`);
    return undefined;
  }
  const files: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') {
      errors.push(`delegate: task.files for "${agentId}" must contain strings only`);
      continue;
    }
    const path = item.trim().replace(/\\/g, '/').replace(/^\.\//, '');
    if (!path) continue;
    if (!isPathSafe(path)) {
      errors.push(`delegate: unsafe path "${item}" ignored for "${agentId}"`);
      continue;
    }
    if (!files.includes(path)) files.push(path);
  }
  return files.length > 0 ? files : undefined;
}

export function parseDelegateTasks(
  args: Record<string, unknown>,
  profiles: readonly AgentProfile[],
  opts: { isolation?: TeamIsolation } = {},
): { tasks: DelegateTask[]; errors: string[] } {
  const isolated = opts.isolation === 'worktree';
  const errors: string[] = [];
  const raw = args.tasks;
  if (!Array.isArray(raw) || raw.length === 0) {
    return { tasks: [], errors: ['delegate: `tasks` must be a non-empty array'] };
  }
  if (raw.length > MAX_DELEGATE_TASKS) {
    errors.push(
      `delegate: at most ${MAX_DELEGATE_TASKS} tasks per call (got ${raw.length}); extra tasks ignored`,
    );
  }
  const byId = new Map(profiles.map((p) => [normalizeAgentId(p.id), p] as const));
  const seen = new Set<string>();
  const tasks: DelegateTask[] = [];
  for (const item of raw.slice(0, MAX_DELEGATE_TASKS)) {
    if (!item || typeof item !== 'object') {
      errors.push('delegate: each task must be an object');
      continue;
    }
    const agent = normalizeAgentId((item as { agent?: unknown }).agent);
    const task = String((item as { task?: unknown }).task ?? '').trim();
    if (!agent) {
      errors.push('delegate: task.agent is required');
      continue;
    }
    if (!byId.has(agent)) {
      errors.push(
        `delegate: unknown agent "${agent}" (available: ${profiles.map((p) => p.id).join(', ')})`,
      );
      continue;
    }
    if (!task) {
      errors.push(`delegate: task for "${agent}" is empty`);
      continue;
    }
    const key = `${agent}\u0000${task}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const files = parseTaskFiles((item as { files?: unknown }).files, agent, errors);
    const next: DelegateTask = { agentId: agent, task, ...(files ? { files } : {}) };
    // A1 — yazma görevleri arasında dosya çakışması reddedilir. Yazma kilidi
    // yazmaları sıraya sokar ama iki ajanı aynı dosyaya salmak "son yazan
    // kazanır" davranışı üretir; bunun yerine ikinci görev koşturulmaz ve
    // modele gerekçeli hata döner (tekrar denemek koordinatörün kararı).
    const profile = byId.get(agent);
    if (profile?.write === true) {
      if (!files || files.length === 0) {
        // Yazma görevi dosya kapsamı bildirmeden koşamaz: çakışma kontrolü
        // yapılamaz ve kapsam dışı yazma riski doğar (eskiden yalnız uyarı
        // verilip görev koşuluyordu). Görev reddedilir, model düzeltip
        // yeniden çağırabilir.
        errors.push(
          `delegate: write task for "${agent}" requires \`files\` scope — rejected; ` +
            'list the workspace-relative files this worker will modify',
        );
        continue;
      }
      // A3 worktree modunda çakışma reddi YOK: her worker kendi kopyasında
      // yazar, çakışma merge anında atomic olarak ortaya çıkar. `files`
      // hâlâ zorunlu (commit kapsamı + prompt sınırı için).
      // Etkin kapsam: görevin dosyaları profilin `writePaths` sınırı içinde
      // olmalı. Dışarıdaki bir dosya onay kartında görünse bile araç kapısında
      // reddedileceği için görev baştan reddedilir (kısmi ilerleme korunur).
      if (profile.writePaths && profile.writePaths.length > 0) {
        const outside = files.filter((f) => !isPathInWriteScope(profile.writePaths!, f));
        if (outside.length > 0) {
          errors.push(
            `delegate: write task for "${agent}" rejected — ${outside
              .map((f) => `"${f}"`)
              .join(', ')} outside the agent's write scope (${profile.writePaths.join(', ')})`,
          );
          continue;
        }
      }
      if (isolated) {
        tasks.push(next);
        continue;
      }
      // Çağrılar arası çakışma: başka bir delegasyon (başka oturum dahil)
      // hâlâ aynı dosyaya yazıyorsa bu görev de reddedilir.
      const activeClash = files.filter((f) => activeTaskFileScopes.has(f));
      if (activeClash.length > 0) {
        errors.push(
          `delegate: write task for "${agent}" rejected — ${activeClash
            .map((f) => `"${f}"`)
            .join(', ')} already targeted by an active write task in another ` +
            'delegation; split the work or delegate it in a later call',
        );
        continue;
      }
      const clash = tasks.find(
        (t) => byId.get(t.agentId)?.write === true && tasksConflict(t, next),
      );
      if (clash) {
        const shared = [...(taskFileSet(next) ?? [])].filter((f) => taskFileSet(clash)?.has(f));
        errors.push(
          `delegate: write task for "${agent}" rejected — ${shared
            .map((f) => `"${f}"`)
            .join(', ')} already targeted by "${clash.agentId}" in this call; ` +
            'split the work or delegate it in a later call',
        );
        continue;
      }
    }
    tasks.push(next);
  }
  return { tasks, errors };
}

/**
 * Görevleri **paralel** yürütür. Bir worker hata verse bile diğerleri devam
 * eder; sonuçlar çağrı sırasıyla döner (transcript deterministik kalır).
 */
export interface DelegationJournalContext {
  /** Lead'in `delegate` tool çağrısı kimliği (günlük anahtarı). */
  callId?: string;
  sessionId?: string;
  leadRunId?: string;
  /** `delegate` çağrısı anındaki lead run durumu (restart'ta sürmek için). */
  leadState?: string;
}

function normalizeJournalTask(task: DelegateTask): JournalTask {
  const files = task.files && task.files.length > 0 ? [...task.files] : undefined;
  return { agentId: task.agentId, task: task.task, ...(files ? { files } : {}) };
}

function journalTasksEqual(a: readonly JournalTask[], b: readonly DelegateTask[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const left = a[i];
    const right = b[i];
    if (!left || !right) return false;
    if (
      normalizeAgentId(left.agentId) !== normalizeAgentId(right.agentId) ||
      left.task !== right.task ||
      JSON.stringify(left.files ?? []) !== JSON.stringify(right.files ?? [])
    ) {
      return false;
    }
  }
  return true;
}

function outcomeToJournal(outcome: DelegateOutcome, task: DelegateTask): JournalOutcome {
  return {
    task: normalizeJournalTask(task),
    ok: outcome.ok,
    text: outcome.text,
    steps: outcome.steps,
    ...(outcome.worktree ? { worktree: outcome.worktree } : {}),
    ...(outcome.durationMs !== undefined ? { durationMs: outcome.durationMs } : {}),
    ...(outcome.usage ? { usage: outcome.usage } : {}),
  };
}

function outcomeFromJournal(
  stored: JournalOutcome,
  task: DelegateTask,
  profile: AgentProfile | null,
): DelegateOutcome {
  return {
    task,
    profile,
    ok: stored.ok,
    text: stored.text,
    steps: stored.steps,
    ...(stored.worktree ? { worktree: stored.worktree } : {}),
    ...(stored.durationMs !== undefined ? { durationMs: stored.durationMs } : {}),
    ...(stored.usage ? { usage: stored.usage } : {}),
  };
}

/**
 * Görevleri **paralel** yürütür. Bir worker hata verse bile diğerleri devam
 * eder; sonuçlar çağrı sırasıyla döner (transcript deterministik kalır).
 *
 * D1: `deps.journal` + `ctx.callId` verilirse her görevin sonucu ve onay
 * bekleyen worker'ın run durumu kalıcı günlüğe yazılır; aynı çağrı tekrar
 * sürüldüğünde tamamlanmış görevler koşturulmadan günlükten döner.
 */
export async function runDelegation(
  tasks: readonly DelegateTask[],
  deps: TeamDeps,
  history: AgentHistoryItem[],
  signal?: AbortSignal,
  ctx?: DelegationJournalContext,
): Promise<DelegateOutcome[]> {
  const byId = new Map(deps.profiles.map((p) => [normalizeAgentId(p.id), p] as const));
  const isolated = deps.isolation === 'worktree';
  const journalActive = Boolean(deps.journal && ctx?.callId && ctx?.sessionId);
  let journal: DelegationJournalEntry | null = null;
  let persistChain: Promise<void> = Promise.resolve();
  const persist = (): Promise<void> => {
    if (!journalActive || !journal || !deps.journal) return Promise.resolve();
    const snapshot = JSON.parse(JSON.stringify(journal)) as DelegationJournalEntry;
    snapshot.updatedAt = Date.now();
    persistChain = persistChain.then(
      () => deps.journal!.save(snapshot).catch(() => undefined),
      () => deps.journal!.save(snapshot).catch(() => undefined),
    );
    return persistChain;
  };
  if (journalActive) {
    try {
      const loaded = await deps.journal!.load(ctx!.callId!);
      if (loaded && !journalTasksEqual(loaded.tasks, tasks)) {
        // Aynı callId farklı görevlerle geldi (teorik); eski kayıt güvenilmez.
        await deps.journal!.delete(ctx!.callId!);
        journal = null;
      } else if (loaded) {
        journal = {
          ...loaded,
          tasks: tasks.map(normalizeJournalTask),
          outcomes: tasks.map((_, i) => loaded.outcomes[i] ?? null),
          workers: tasks.map((_, i) => loaded.workers[i] ?? null),
          ...(ctx!.leadState && !loaded.leadState ? { leadState: ctx!.leadState } : {}),
          ...(ctx!.leadRunId && !loaded.leadRunId ? { leadRunId: ctx!.leadRunId } : {}),
        };
      }
      if (!journal) {
        journal = {
          callId: ctx!.callId!,
          sessionId: ctx!.sessionId!,
          ...(ctx!.leadRunId ? { leadRunId: ctx!.leadRunId } : {}),
          tasks: tasks.map(normalizeJournalTask),
          outcomes: tasks.map(() => null),
          workers: tasks.map(() => null),
          ...(ctx!.leadState ? { leadState: ctx!.leadState } : {}),
          createdAt: Date.now(),
          updatedAt: Date.now(),
        };
      }
      await persist();
    } catch {
      // Günlük açılamadıysa delegasyon normal akışla sürer.
      journal = null;
    }
  }
  // A3: worktree'ler pahalı (disk kopyası) — eşzamanlı izole yazma koşusu
  // sınırlanır. Salt-okunur görevler bu kapıya girmez.
  const worktreeSlots = createSlotLimiter(MAX_CONCURRENT_WORKTREES);
  const acquireWorktreeSlot = worktreeSlots.acquire;
  const releaseWorktreeSlot = worktreeSlots.release;
  // Sağlayıcı başına eşzamanlı worker kapısı: aynı provider'a 6 paralel istek
  // atmak 429/kota yakabilir; farklı sağlayıcılar birbirini beklemez.
  const providerActive = new Map<string, number>();
  const providerWaiters = new Map<string, Array<() => void>>();
  const acquireProviderSlot = async (provider: string): Promise<void> => {
    const active = providerActive.get(provider) ?? 0;
    if (active < MAX_CONCURRENT_PER_PROVIDER) {
      providerActive.set(provider, active + 1);
      return;
    }
    // Slot doğrudan devredilir: wait çözüldüğünde sayaç artırılmaz, aksi
    // halde araya giren yeni bir çağrı sınırı aşabilir.
    await new Promise<void>((resolve) => {
      const list = providerWaiters.get(provider) ?? [];
      list.push(resolve);
      providerWaiters.set(provider, list);
    });
  };
  const releaseProviderSlot = (provider: string): void => {
    const waiters = providerWaiters.get(provider);
    const waiter = waiters?.shift();
    if (waiters && waiters.length === 0) providerWaiters.delete(provider);
    if (waiter) {
      waiter();
      return;
    }
    const next = (providerActive.get(provider) ?? 0) - 1;
    if (next <= 0) providerActive.delete(provider);
    else providerActive.set(provider, next);
  };
  const outcomes = await Promise.all(
    tasks.map(async (task, index): Promise<DelegateOutcome> => {
      const profile = byId.get(task.agentId) ?? null;
      if (!profile) {
        return {
          task,
          profile: null,
          ok: false,
          text: `✗ unknown agent "${task.agentId}"`,
          steps: 0,
        };
      }
      const storedOutcome = journal?.outcomes[index];
      if (storedOutcome) {
        // D1: tamamlanmış görev yeniden koşturulmaz (yan etki tekrarı yok).
        return outcomeFromJournal(storedOutcome, task, profile);
      }
      if (signal?.aborted) {
        return { task, profile, ok: false, text: '✗ cancelled', steps: 0 };
      }
      const budgetNow = deps.budget?.snapshot();
      if (budgetNow?.exceeded) {
        return { task, profile, ok: false, text: teamBudgetExceededText(budgetNow), steps: 0 };
      }
      const savedWorker = journal?.workers[index] ?? null;
      // D1: yazabilen worker yarıda kesilmiş ve güvenli onay durağı yoksa
      // otomatik yeniden koşturulmaz — kısmi dosya değişiklikleri tekrarlanmasın.
      if (savedWorker && !savedWorker.runState && profile.write === true) {
        const outcome: DelegateOutcome = {
          task,
          profile,
          ok: false,
          text:
            '✗ interrupted before completion — write task was not re-run automatically ' +
            '(a partial file change may exist); review the workspace and delegate again if needed',
          steps: 0,
        };
        if (journal) {
          journal.outcomes[index] = outcomeToJournal(outcome, task);
          journal.workers[index] = null;
          await persist();
        }
        return outcome;
      }
      const gated = isolated && profile.write === true;
      let worktreeHeld = false;
      let providerHeld = false;
      let releaseScopes: (() => void) | null = null;
      try {
        await acquireProviderSlot(profile.provider);
        providerHeld = true;
        if (gated) {
          await acquireWorktreeSlot();
          worktreeHeld = true;
        }
        // Görev süresince dosyalar aktif kapsama girer: eşzamanlı başka bir
        // delegasyon aynı dosyaya yazma görevi parse edemez (bkz. üstteki kayıt).
        // Worktree modunda kökler ayrıdır; kayıt tutulmaz, çakışma merge'de çıkar.
        releaseScopes =
          !isolated && profile.write === true && task.files && task.files.length > 0
            ? registerTaskFileScopes(task.files)
            : null;
        const startedAt = Date.now();
        const resume =
          savedWorker?.runState != null
            ? {
                runId: savedWorker.runId,
                runState: savedWorker.runState,
                ...(savedWorker.branch ? { branch: savedWorker.branch } : {}),
                ...(savedWorker.worktreePath ? { worktreePath: savedWorker.worktreePath } : {}),
              }
            : undefined;
        const res = await deps.runWorker({
          profile,
          task: task.task,
          ...(task.files ? { files: task.files } : {}),
          // Yazma görevinin dosya kapsamı araç kapısında zorunlu sınır olur.
          ...(profile.write === true && task.files && task.files.length > 0
            ? { writePaths: task.files }
            : {}),
          history,
          signal,
          isolation: deps.isolation,
          ...(resume ? { resume } : {}),
          ...(journal
            ? {
                onState: (state) => {
                  if (!journal) return;
                  journal.workers[index] = {
                    runId: state.runId,
                    ...(state.runState !== undefined ? { runState: state.runState } : {}),
                    ...(state.branch ? { branch: state.branch } : {}),
                    ...(state.worktreePath ? { worktreePath: state.worktreePath } : {}),
                  };
                  void persist();
                },
              }
            : {}),
        });
        const outcome: DelegateOutcome = {
          task,
          profile,
          ok: !res.error,
          text: res.error ? `✗ ${res.error}` : res.text,
          steps: res.steps,
          durationMs: Date.now() - startedAt,
          ...(res.usage ? { usage: res.usage } : {}),
          ...(res.worktree ? { worktree: res.worktree } : {}),
        };
        if (journal) {
          journal.outcomes[index] = outcomeToJournal(outcome, task);
          journal.workers[index] = null;
          await persist();
        }
        return outcome;
      } catch (error) {
        const outcome: DelegateOutcome = {
          task,
          profile,
          ok: false,
          text: `✗ ${error instanceof Error ? error.message : String(error)}`,
          steps: 0,
        };
        if (journal) {
          journal.outcomes[index] = outcomeToJournal(outcome, task);
          journal.workers[index] = null;
          await persist();
        }
        return outcome;
      } finally {
        releaseScopes?.();
        if (worktreeHeld) releaseWorktreeSlot();
        if (providerHeld) releaseProviderSlot(profile.provider);
      }
    }),
  );
  if (journalActive && journal && deps.journal && ctx?.callId) {
    await persist();
    // Tüm görevler sonuçlandı; günlük görevi tamamlandı (lead raporu alacak).
    await deps.journal.delete(ctx.callId).catch(() => undefined);
  }
  return outcomes;
}

/**
 * Delegasyon sonuçlarını koordinatörün tool-result mesajına çevirir.
 * Her rapor ayrıca karakter sınırına çekilir; toplam metin de sınırlanır.
 */
export function formatDelegationReport(
  outcomes: readonly DelegateOutcome[],
  errors: readonly string[] = [],
): string {
  const parts: string[] = [];
  for (const outcome of outcomes) {
    const profile = outcome.profile;
    const label = profile
      ? `${profile.name} (${profile.provider}/${profile.model})`
      : outcome.task.agentId;
    const status = outcome.ok ? 'ok' : 'error';
    const capped = capSubagentResult(outcome.text, TEAM_RESULT_MAX_CHARS);
    const scope =
      outcome.task.files && outcome.task.files.length > 0
        ? `\nfiles: ${outcome.task.files.join(', ')}`
        : '';
    const wt = outcome.worktree;
    const worktreeLine = wt
      ? wt.committed
        ? `\nworktree branch: ${wt.branch} · ${wt.fileCount ?? '?'} file(s), +${wt.insertions ?? '?'}/-${wt.deletions ?? '?'} (committed${wt.commitSha ? ` ${wt.commitSha.slice(0, 8)}` : ''}) — merge with merge_worker("${wt.branch}") after review`
        : `\nworktree branch: ${wt.branch} · no committed changes (workspace untouched)`
      : '';
    const scopeWarning =
      wt?.outOfScope && wt.outOfScope.length > 0
        ? `\nWARNING: changed files outside task scope: ${wt.outOfScope.join(', ')}`
        : '';
    const timing =
      outcome.durationMs !== undefined ? ` · ${(outcome.durationMs / 1000).toFixed(1)}s` : '';
    const tokens = outcome.usage
      ? `\ntokens: ${outcome.usage.input} in / ${outcome.usage.output} out`
      : '';
    parts.push(
      `## ${label} · ${status} · ${outcome.steps} step(s)${timing}\n` +
        `task: ${outcome.task.task}${scope}${worktreeLine}${scopeWarning}${tokens}\n` +
        capped.text,
    );
  }
  if (errors.length > 0) parts.push(`## warnings\n${errors.join('\n')}`);
  if (parts.length === 0) return '[delegation report] no tasks executed';
  // Toplam rapor da koordinatörün bağlamını şişirmesin.
  const text = `[delegation report]\n${parts.join('\n\n')}`;
  return capSubagentResult(text, MAX_DELEGATE_TASKS * TEAM_RESULT_MAX_CHARS + 2_000).text;
}

/**
 * `delegate` tool çağrısını uçtan uca yürütür (parse + paralel koşum + rapor).
 * `agent.ts` içindeki `executeTool` bu tek kapıyı kullanır.
 */
export async function executeDelegation(
  deps: TeamDeps,
  args: Record<string, unknown>,
  history: AgentHistoryItem[],
  signal?: AbortSignal,
  ctx?: DelegationJournalContext,
): Promise<string> {
  if (deps.profiles.length === 0) return '[delegation report] no teammates are configured';
  const { tasks, errors } = parseDelegateTasks(args, deps.profiles, {
    isolation: deps.isolation,
  });
  // Prompt'taki "en fazla 2 doğrulama turu" kuralını motor da zorlar: sayaç
  // verilmişse sınırı aşan verifier görevleri koşturulmaz, diğer görevler sürer.
  let allowed = tasks;
  let reportErrors = errors;
  if (deps.verifierRounds && tasks.some((t) => byIdRole(deps.profiles, t.agentId) === 'verifier')) {
    const verifierTasks = tasks.filter((t) => byIdRole(deps.profiles, t.agentId) === 'verifier');
    if (deps.verifierRounds.used >= MAX_VERIFIER_ROUNDS) {
      allowed = tasks.filter((t) => byIdRole(deps.profiles, t.agentId) !== 'verifier');
      reportErrors = [
        ...errors,
        `delegate: verifier round limit reached (max ${MAX_VERIFIER_ROUNDS} verification rounds) — ` +
          'verification tasks were not run; summarize the remaining findings to the user or fix them directly',
      ];
    } else if (verifierTasks.length > 0) {
      deps.verifierRounds.used += 1;
    }
  }
  if (allowed.length === 0) {
    return formatDelegationReport([], reportErrors.length > 0 ? reportErrors : ['no valid tasks']);
  }
  const outcomes = await runDelegation(allowed, deps, history, signal, ctx);
  return formatDelegationReport(outcomes, reportErrors);
}

/** Profil rolünü normalize kimlikle bulur (verifier tur sayacı için). */
function byIdRole(profiles: readonly AgentProfile[], agentId: string): AgentProfile['role'] {
  const id = normalizeAgentId(agentId);
  return profiles.find((p) => normalizeAgentId(p.id) === id)?.role;
}

/** Test/UI için: bir olayın worker'a mı ait olduğunu işaretlemek amacıyla. */
export type TeamEventSink = (profile: AgentProfile, event: AgentEvent) => void;

// ── A3: merge_worker ────────────────────────────────────────────────────────

/**
 * Merge sonucunu koordinatörün okuyacağı metne çevirir. Çakışmada dosya
 * listesi verilir; işin kullanıcıya/koordinatöre bırakıldığı açıkça söylenir
 * (LLM çakışma çözmez — tasarım kararı).
 */
export function formatMergeReport(branch: string, outcome: TeamMergeOutcome): string {
  const files =
    outcome.fileCount !== undefined
      ? ` · ${outcome.fileCount} file(s), +${outcome.insertions ?? '?'}/-${outcome.deletions ?? '?'}`
      : '';
  switch (outcome.status) {
    case 'merged':
      return `[merge_worker] merged branch "${branch}"${files}${outcome.commitSha ? ` (commit ${outcome.commitSha.slice(0, 8)})` : ''}. The worktree was removed.`;
    case 'already-merged':
      return `[merge_worker] branch "${branch}" was already contained in the current branch — nothing to merge${files}.`;
    case 'conflict': {
      const list =
        outcome.conflictedFiles && outcome.conflictedFiles.length > 0
          ? `\nconflicting files:\n${outcome.conflictedFiles.map((f) => `- ${f}`).join('\n')}`
          : '';
      return `[merge_worker] CONFLICT merging "${branch}"${files} — aborted atomically, no files were changed and the worktree is preserved.${list}\nDo not resolve this yourself: report the conflict to the user (or re-delegate the remaining work as a fresh task).`;
    }
    case 'dirty':
      return `[merge_worker] cannot merge "${branch}" — the main workspace has uncommitted changes. Commit, stash or discard them (ask the user) and call merge_worker again.${outcome.message ? `\n${outcome.message}` : ''}`;
    default:
      return `[merge_worker] merging "${branch}" failed${outcome.message ? `: ${outcome.message}` : ''}. The worktree is preserved; report this to the user.`;
  }
}

/**
 * `merge_worker` aracını uçtan uca yürütür: dal deseni doğrulanır, köprü
 * çağrılır, sonuç rapora çevrilir. Onay kapısı `policy.ts`'tedir (her zaman
 * kullanıcı onayı) — bu fonksiyon yalnız onay sonrası çalışır.
 */
export async function executeMergeWorker(
  deps: TeamDeps,
  args: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<string> {
  const branch = String(args.branch ?? '').trim();
  if (!branch) return '[merge_worker] `branch` is required (see the delegation report)';
  if (!isTeamBranch(branch)) {
    return `[merge_worker] "${branch}" is not a MacroCode team worktree branch (expected macrocode/<run>/<agent>); refusing to merge.`;
  }
  if (deps.isolation !== 'worktree') {
    return '[merge_worker] worktree isolation is not enabled for this team';
  }
  if (!deps.mergeWorker) {
    return '[merge_worker] merging is not available in this runtime';
  }
  if (signal?.aborted) return '[merge_worker] cancelled';
  try {
    const outcome = await deps.mergeWorker(branch, signal);
    return formatMergeReport(branch, outcome);
  } catch (error) {
    return `[merge_worker] merging "${branch}" failed: ${error instanceof Error ? error.message : String(error)}`;
  }
}
