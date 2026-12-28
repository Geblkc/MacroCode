import type { TranslationKey } from './i18n';
import type { AgentActivity, AgentActivityPhase } from '../store/agentActivity';
import type { TeamRun } from '../store/teamActivity';

/** Aşamanın composer öneki, placeholder ve canlı duyuruda kullanılan etiketi. */
export const AGENT_ACTIVITY_LABEL: Record<AgentActivityPhase, TranslationKey> = {
  preparing: 'agentActivity.preparing',
  thinking: 'agentActivity.thinking',
  writing: 'agentActivity.writing',
  tool: 'agentActivity.tool',
  awaiting_approval: 'agentActivity.awaitingApproval',
  retrying: 'agentActivity.retrying',
  finalizing: 'agentActivity.finalizing',
};

export function agentActivityLabelKey(phase: AgentActivityPhase): TranslationKey {
  return AGENT_ACTIVITY_LABEL[phase];
}

/** Pikselli maskotun çizebileceği durumlar. */
export type MascotState = 'idle' | 'think' | 'type' | 'tool' | 'ok' | 'err';

/**
 * Composer önekinin (`❯`) gösterge durumu.
 *
 * `idle`: agent yok — önek sade `❯` olarak kalır.
 * `active`/`tool`/`warn`: çalışıyor — önek yerinde dönen halka belirir.
 * Renk ayrımı CSS'te `data-agent-state` üzerinden yapılır; burada yalnız
 * "çalışıyor mu, hangi renk ailesi" saf olarak türetilir.
 */
export type ComposerPrefixState = 'idle' | 'active' | 'tool' | 'warn';

export function composerPrefixState(
  activity: AgentActivity | null | undefined,
): ComposerPrefixState {
  if (!activity) return 'idle';
  if (activity.phase === 'tool') return 'tool';
  if (activity.phase === 'awaiting_approval' || activity.phase === 'retrying') return 'warn';
  return 'active';
}

/**
 * Agent aşaması → maskot animasyonu.
 * Aşama yoksa (agent boşta) maskot sakince bekler.
 */
export function mascotStateForPhase(phase: AgentActivityPhase): MascotState {
  switch (phase) {
    case 'thinking':
      return 'think';
    case 'writing':
      return 'type';
    case 'tool':
      return 'tool';
    case 'retrying':
      return 'err';
    case 'finalizing':
      return 'ok';
    case 'preparing':
    case 'awaiting_approval':
    default:
      return 'idle';
  }
}

/** Ana maskotun yanında beliren küçük (subagent/worker) maskotlardan biri. */
export interface MascotCompanion {
  /** Kararlı anahtar: worker `runId`'si ya da `tool:<id>`; mount animasyonu bunu kullanır. */
  key: string;
  state: MascotState;
}

/**
 * Çalışan alt-agent maskotlarını türetir (saf).
 *
 * Öncelik takım worker'larında: çalışan her worker bir maskot alır ve fazı
 * kendi animasyonuna yansır. Worker yokken tekil `subagent` aracı
 * çalışıyorsa tek maskot ('tool' animasyonu) çıkar. `delegate` aracı bu
 * tekil maskotu üretmez — o zaten worker maskotlarıyla temsil edilir,
 * çift sayım olmaz. `sessionId` verilirse yalnız o oturumun worker'ları sayılır.
 */
export function companionMascots(
  activity: AgentActivity | null | undefined,
  runs: readonly TeamRun[],
  sessionId?: string | null,
): MascotCompanion[] {
  const running = runs
    .filter((r) => r.status === 'running' && (sessionId == null || r.sessionId === sessionId))
    .sort((a, b) => a.startedAt - b.startedAt);

  if (running.length > 0) {
    return running.map((r) => ({ key: r.runId, state: mascotStateForPhase(r.phase) }));
  }

  if (activity?.phase === 'tool' && activity.tool?.name === 'subagent') {
    return [{ key: `tool:${activity.tool.id}`, state: 'tool' }];
  }

  return [];
}

/** Araç adı → kısa, eylem odaklı insan dili etiket. */
export const AGENT_TOOL_LABEL: Record<string, TranslationKey> = {
  read_file: 'tool.name.readFile',
  write_file: 'tool.name.writeFile',
  edit_file: 'tool.name.editFile',
  propose_patch: 'tool.name.proposePatch',
  exec: 'tool.name.exec',
  exec_readonly: 'tool.name.execReadonly',
  grep: 'tool.name.grep',
  glob: 'tool.name.glob',
  list_dir: 'tool.name.listDir',
  todo: 'tool.name.todo',
  plan: 'tool.name.plan',
  subagent: 'tool.name.subagent',
  create_snapshot: 'tool.name.snapshot',
};

export function agentToolLabelKey(name: string): TranslationKey | null {
  return AGENT_TOOL_LABEL[name] ?? null;
}
