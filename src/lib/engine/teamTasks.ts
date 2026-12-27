/**
 * P1 — paylaşılan takım görev listesi + bağımlılıklar (saf motor katmanı).
 *
 * Koordinatör `delegate` çağrılarından önce işi parçalara ayırıp kalıcı bir
 * panoya yazabilir; her görev bir ajana atanabilir ve başka görevlere
 * **bağımlı** olabilir. Bağımlılığı tamamlanmamış görev `start`/`done`
 * reddedilir — böylece model paralel delegasyon sırasını kendi kafasına göre
 * bozamaz. Pano oturum verisinde (`Session.teamTasks`) yaşar; restart sonrası
 * korunur ve TeamPane'de görünür.
 *
 * Saf modül: React/store bağımlılığı yok; `executeTeamTask` yalnız verilen
 * `load/save` bağlamı üzerinden yazar.
 */
import { normalizeWritePaths } from './writeScope';

export type TeamTaskStatus = 'pending' | 'in_progress' | 'done' | 'failed';

export interface TeamTask {
  id: string;
  title: string;
  status: TeamTaskStatus;
  /** Sorumlu ajan kimliği (yoksa koordinatörün kendisi). */
  agentId?: string;
  /** Bu görev başlamadan önce `done` olması gereken görev kimlikleri. */
  dependsOn: string[];
  /** İlgili çalışma alanı-göreli dosyalar (bilgi amaçlı). */
  files?: string[];
  /** Sonuç/not (done/failed sonrası kısa özet). */
  result?: string;
  createdAt: number;
  updatedAt: number;
}

export const MAX_TEAM_TASKS = 32;
const MAX_TITLE = 200;
const MAX_RESULT = 500;

/** Görev kimliği: `[a-z0-9-]`, 1–32 karakter, baş/son tire yok. */
export function normalizeTeamTaskId(raw: unknown): string {
  const s = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return s.slice(0, 32).replace(/-+$/g, '');
}

const STATUSES: readonly TeamTaskStatus[] = ['pending', 'in_progress', 'done', 'failed'];

function normalizeStatus(raw: unknown): TeamTaskStatus {
  return typeof raw === 'string' && (STATUSES as readonly string[]).includes(raw)
    ? (raw as TeamTaskStatus)
    : 'pending';
}

function normalizeDeps(raw: unknown, selfId: string): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    const id = normalizeTeamTaskId(item);
    if (!id || id === selfId || out.includes(id)) continue;
    out.push(id);
  }
  return out.slice(0, MAX_TEAM_TASKS);
}

function normalizeTask(raw: unknown): TeamTask | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = normalizeTeamTaskId(r.id);
  if (!id) return null;
  const title = String(r.title ?? '')
    .trim()
    .slice(0, MAX_TITLE);
  if (!title) return null;
  const agentId = normalizeTeamTaskId(r.agentId);
  const files = normalizeWritePaths(r.files);
  const result = String(r.result ?? '')
    .trim()
    .slice(0, MAX_RESULT);
  const now = Date.now();
  return {
    id,
    title,
    status: normalizeStatus(r.status),
    ...(agentId ? { agentId } : {}),
    dependsOn: normalizeDeps(r.dependsOn, id),
    ...(files ? { files } : {}),
    ...(result ? { result } : {}),
    createdAt: typeof r.createdAt === 'number' ? r.createdAt : now,
    updatedAt: typeof r.updatedAt === 'number' ? r.updatedAt : now,
  };
}

/**
 * Dış girdiden (Session JSON / localStorage / yedek) panoyu güvenli hale getirir:
 * geçersiz görev/bağımlılık atılır, kimlikler benzersizdir, üst sınır uygulanır.
 */
export function normalizeTeamTasks(raw: unknown): TeamTask[] {
  if (!Array.isArray(raw)) return [];
  const out: TeamTask[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (out.length >= MAX_TEAM_TASKS) break;
    const task = normalizeTask(item);
    if (!task || seen.has(task.id)) continue;
    seen.add(task.id);
    out.push(task);
  }
  // Var olmayan bağımlılıklar temizlenir: aksi hâlde görev sonsuza dek
  // "blocked" kalır ve model beklenmedik şekilde ilerleyemez.
  const ids = new Set(out.map((t) => t.id));
  return out.map((task) => {
    const deps = task.dependsOn.filter((d) => ids.has(d) && d !== task.id);
    return deps.length === task.dependsOn.length ? task : { ...task, dependsOn: deps };
  });
}

/** Görevin eksik (henüz `done` olmayan) bağımlılıkları. */
export function unmetDependencies(task: TeamTask, tasks: readonly TeamTask[]): string[] {
  if (task.dependsOn.length === 0) return [];
  const byId = new Map(tasks.map((t) => [t.id, t] as const));
  return task.dependsOn.filter((id) => byId.get(id)?.status !== 'done');
}

/** Bağımlılıkları tamamlanmış, başlamaya hazır bekleyen görevler. */
export function readyTeamTasks(tasks: readonly TeamTask[]): TeamTask[] {
  return tasks.filter((t) => t.status === 'pending' && unmetDependencies(t, tasks).length === 0);
}

/** Bağımlılığı bekleyen görevler (pending/in_progress). */
export function blockedTeamTasks(tasks: readonly TeamTask[]): TeamTask[] {
  return tasks.filter(
    (t) => t.status !== 'done' && t.status !== 'failed' && unmetDependencies(t, tasks).length > 0,
  );
}

export interface AddTeamTaskInput {
  id?: string;
  title: string;
  agentId?: string;
  dependsOn?: string[];
  files?: string[];
}

/**
 * Yeni görev ekler. Hata durumunda pano değişmez (`error` dolu döner).
 * Bağımlılıklar yalnız mevcut görevlere referans verebilir; kendine bağımlılık
 * ve döngü reddedilir.
 */
export function addTeamTask(
  tasks: readonly TeamTask[],
  input: AddTeamTaskInput,
  opts: { agentIds?: readonly string[] } = {},
): { tasks: TeamTask[]; task?: TeamTask; error?: string } {
  if (tasks.length >= MAX_TEAM_TASKS) {
    return { tasks: [...tasks], error: `task limit reached (${MAX_TEAM_TASKS})` };
  }
  const title = String(input.title ?? '')
    .trim()
    .slice(0, MAX_TITLE);
  if (!title) return { tasks: [...tasks], error: 'title is required' };
  const ids = new Set(tasks.map((t) => t.id));
  let id = normalizeTeamTaskId(input.id);
  if (input.id !== undefined && !id) {
    return { tasks: [...tasks], error: `invalid task id "${String(input.id)}"` };
  }
  if (!id) {
    let n = tasks.length + 1;
    while (ids.has(`t-${n}`)) n++;
    id = `t-${n}`;
  }
  if (ids.has(id)) return { tasks: [...tasks], error: `task "${id}" already exists` };
  const agentId = normalizeTeamTaskId(input.agentId);
  if (agentId && opts.agentIds && !opts.agentIds.includes(agentId)) {
    return {
      tasks: [...tasks],
      error: `unknown agent "${agentId}" (available: ${opts.agentIds.join(', ') || 'none'})`,
    };
  }
  const requested = Array.isArray(input.dependsOn)
    ? input.dependsOn.map((d) => normalizeTeamTaskId(d)).filter(Boolean)
    : [];
  if (requested.includes(id)) {
    return { tasks: [...tasks], error: `task "${id}" cannot depend on itself` };
  }
  const dependsOn = [...new Set(requested)].filter((d) => d !== id);
  if (Array.isArray(input.dependsOn) && input.dependsOn.length > 0 && dependsOn.length === 0) {
    return { tasks: [...tasks], error: 'dependsOn has no valid dependency' };
  }
  const missing = dependsOn.filter((d) => !ids.has(d));
  if (missing.length > 0) {
    return { tasks: [...tasks], error: `unknown dependency: ${missing.join(', ')}` };
  }
  const files = normalizeWritePaths(input.files);
  const now = Date.now();
  const task: TeamTask = {
    id,
    title,
    status: 'pending',
    ...(agentId ? { agentId } : {}),
    dependsOn,
    ...(files ? { files } : {}),
    createdAt: now,
    updatedAt: now,
  };
  return { tasks: [...tasks, task], task };
}

/** Görevi `in_progress` yapar; bağımlılıklar tamamlanmamışsa reddedilir. */
export function startTeamTask(
  tasks: readonly TeamTask[],
  id: string,
): { tasks: TeamTask[]; error?: string } {
  const taskId = normalizeTeamTaskId(id);
  const task = tasks.find((t) => t.id === taskId);
  if (!task) return { tasks: [...tasks], error: `task "${id}" not found` };
  if (task.status === 'done' || task.status === 'failed') {
    return { tasks: [...tasks], error: `task "${taskId}" is already ${task.status}` };
  }
  if (task.status === 'in_progress') {
    return { tasks: [...tasks], error: `task "${taskId}" is already in progress` };
  }
  const waiting = unmetDependencies(task, tasks);
  if (waiting.length > 0) {
    return {
      tasks: [...tasks],
      error: `task "${taskId}" is blocked by unfinished dependencies: ${waiting.join(', ')}`,
    };
  }
  return {
    tasks: tasks.map((t) =>
      t.id === taskId ? { ...t, status: 'in_progress', updatedAt: Date.now() } : t,
    ),
  };
}

/** Görevi `done`/`failed` yapar; bağımlılıklar `done` değilse reddedilir. */
export function finishTeamTask(
  tasks: readonly TeamTask[],
  id: string,
  status: 'done' | 'failed',
  result?: string,
): { tasks: TeamTask[]; error?: string } {
  const taskId = normalizeTeamTaskId(id);
  const task = tasks.find((t) => t.id === taskId);
  if (!task) return { tasks: [...tasks], error: `task "${id}" not found` };
  if (task.status === 'done' || task.status === 'failed') {
    return { tasks: [...tasks], error: `task "${taskId}" is already ${task.status}` };
  }
  const waiting = unmetDependencies(task, tasks);
  if (waiting.length > 0) {
    return {
      tasks: [...tasks],
      error: `task "${taskId}" is blocked by unfinished dependencies: ${waiting.join(', ')}`,
    };
  }
  const note = String(result ?? '')
    .trim()
    .slice(0, MAX_RESULT);
  return {
    tasks: tasks.map((t) =>
      t.id === taskId
        ? {
            ...t,
            status,
            ...(note ? { result: note } : {}),
            updatedAt: Date.now(),
          }
        : t,
    ),
  };
}

/**
 * Pano metni (modele prompt bloğu ve `team_task list` çıktısı).
 * Boş panoda modelin yanlışlıkla görev varmış gibi davranmaması için açık yazılır.
 */
export function formatTeamTasks(tasks: readonly TeamTask[]): string {
  if (tasks.length === 0) return '(team task list is empty)';
  const lines = ['/// shared team tasks:'];
  for (const task of tasks) {
    const waiting = unmetDependencies(task, tasks);
    const flags =
      task.status === 'pending'
        ? waiting.length > 0
          ? `blocked by ${waiting.join(', ')}`
          : 'ready'
        : task.status;
    const parts = [`- ${task.id} [${flags}] ${task.title}`];
    if (task.agentId) parts.push(`@${task.agentId}`);
    if (task.dependsOn.length > 0) parts.push(`deps: ${task.dependsOn.join(', ')}`);
    if (task.files && task.files.length > 0) parts.push(`files: ${task.files.join(', ')}`);
    if (task.result) parts.push(`result: ${task.result}`);
    lines.push(parts.join(' · '));
  }
  const ready = readyTeamTasks(tasks);
  if (ready.length > 0) lines.push(`ready now: ${ready.map((t) => t.id).join(', ')}`);
  return lines.join('\n');
}

/** Lead prompt'una eklenecek görev panosu bloğu. */
export function teamTasksPrompt(tasks: readonly TeamTask[]): string {
  if (tasks.length === 0) return '';
  return (
    '[TEAM TASKS] Shared task board (use the team_task tool to add/start/done/fail tasks; ' +
    'a task cannot start or finish before its dependencies are done):\n' +
    formatTeamTasks(tasks)
  );
}

/** `team_task` aracının motor bağlamı (`useAgent` oturum store'una bağlar). */
export interface TeamTaskContext {
  load: () => TeamTask[];
  save: (tasks: TeamTask[]) => void;
  /** Bilinen ajan kimlikleri (atanan `agent` doğrulanır). */
  agentIds?: readonly string[];
}

const ACTION_ERROR = (action: string) =>
  `✗ team_task: unknown action "${action}" · use list, add, start, done, fail`;

/**
 * `team_task` araç çağrısını yürütür.
 * Girdi doğrulaması katıdır: bilinmeyen bağımlılık/ajan, bağımlılıktan önce
 * bitirme ve bilinmeyen eylem modele gerekçeli hata döner; pano değişmez.
 */
export function executeTeamTask(ctx: TeamTaskContext, args: Record<string, unknown>): string {
  const tasks = normalizeTeamTasks(ctx.load());
  const action = String(args.action ?? '')
    .trim()
    .toLowerCase();
  if (!action || action === 'list') return formatTeamTasks(tasks);
  if (action === 'add') {
    const res = addTeamTask(
      tasks,
      {
        ...(typeof args.id === 'string' ? { id: args.id } : {}),
        title: typeof args.title === 'string' ? args.title : '',
        ...(typeof args.agent === 'string'
          ? { agentId: args.agent }
          : typeof args.agentId === 'string'
            ? { agentId: args.agentId }
            : {}),
        ...(Array.isArray(args.dependsOn) ? { dependsOn: args.dependsOn as string[] } : {}),
        ...(Array.isArray(args.files) ? { files: args.files as string[] } : {}),
      },
      ctx.agentIds ? { agentIds: ctx.agentIds } : {},
    );
    if (res.error || !res.task) return `✗ team_task: ${res.error ?? 'could not add task'}`;
    ctx.save(res.tasks);
    return `/// team task added: ${res.task.id}\n${formatTeamTasks(res.tasks)}`;
  }
  if (action !== 'start' && action !== 'done' && action !== 'fail') {
    return ACTION_ERROR(action);
  }
  const id = typeof args.id === 'string' ? args.id : '';
  if (!id.trim()) return `✗ team_task: "${action}" requires an id`;
  if (action === 'start') {
    const res = startTeamTask(tasks, id);
    if (res.error) return `✗ team_task: ${res.error}`;
    ctx.save(res.tasks);
    return `/// team task started: ${normalizeTeamTaskId(id)}\n${formatTeamTasks(res.tasks)}`;
  }
  if (action === 'done' || action === 'fail') {
    const status = action === 'done' ? 'done' : 'failed';
    const res = finishTeamTask(
      tasks,
      id,
      status,
      typeof args.result === 'string' ? args.result : undefined,
    );
    if (res.error) return `✗ team_task: ${res.error}`;
    ctx.save(res.tasks);
    return `/// team task ${status}: ${normalizeTeamTaskId(id)}\n${formatTeamTasks(res.tasks)}`;
  }
  return ACTION_ERROR(action);
}
