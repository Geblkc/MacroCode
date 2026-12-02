/**
 * Faz 5 — Agent Manager saf türetme katmanı.
 *
 * Kartlar ve aktivite akışı **yalnız gerçek veriden** üretilir: oturumlar,
 * çalışma zamanı aktivitesi (`agentActivity`), oturum bazlı streaming bayrağı
 * ve bekleyen onaylar. Saat/komut/ilan uydurulmaz; mock kart yoktur.
 *
 * React/store bağımlılığı yoktur — yalnız tip importları kullanılır.
 */
import type { AgentMode, Message, Session } from '../types';
import type { AgentActivity, AgentActivityPhase } from '../store/agentActivity';
import type { PendingApproval } from './engine/approvals';
import { deriveTodoState } from './engine/tools/todo';
import { collectChangedFiles } from './sessionInsights';
import { collectImages, collectSnapshots } from './artifacts';

/** Başlangıçta gösterilen kart sayısı; fazlası "daha fazla göster" ile açılır. */
export const MAX_VISIBLE_CARDS = 50;
/** Aktivite akışındaki azami satır. */
export const FEED_LIMIT = 30;

export type AgentCardStatus = 'running' | 'review' | 'done';
export type AgentFilter = 'all' | 'running' | 'review';

export interface AgentCardData {
  sessionId: string;
  /** Oturum adı (Sidebar ile aynı kaynak). */
  name: string;
  /** İlk kullanıcı mesajının ilk satırı — kısa görev özeti. */
  task: string;
  status: AgentCardStatus;
  /** Yalnız çalışan kartlarda gerçek faz. */
  phase: AgentActivityPhase | null;
  /** Yalnız çalışan kartlarda araç hedefi (ham argüman yok). */
  toolTarget: string | null;
  /** Çalışan kartta başlangıç zamanı (activity → streaming → session.updatedAt). */
  startedAt: number | null;
  elapsedMs: number | null;
  /** İnceleme kartlarında bekleyen onay sayısı ve kısa önizleme. */
  pendingCount: number;
  pendingPreview: string[];
  model: string;
  agentMode: AgentMode | undefined;
  stepsTotal: number;
  stepsDone: number;
  filesChanged: number;
  /** snapshot + mesaj eki (gerçek çıktı) sayısı. */
  artifactCount: number;
  lastActivityAt: number;
}

export interface AgentManagerInput {
  sessions: readonly Session[];
  activities: Record<string, AgentActivity>;
  streaming: Record<string, boolean>;
  pending: Record<string, readonly PendingApproval[]>;
  /** Süre ve sıralama hesabı için tek zaman referansı (test edilebilir). */
  now: number;
}

export type ActivityFeedKind = 'tool' | 'approval' | 'run';

export interface ActivityFeedRow {
  id: string;
  ts: number;
  sessionId: string;
  sessionName: string;
  kind: ActivityFeedKind;
  /** `tool` ve `approval` satırlarında araç adı. */
  tool: string | null;
  /** `run` satırında ajan fazı. */
  phase: AgentActivityPhase | null;
  /** `run` satırında araç hedefi. */
  target: string | null;
  /** Gerçek mesaj/onay içeriğinden ilk satır (UI'da kırpılır). */
  text: string;
}

const STATUS_RANK: Record<AgentCardStatus, number> = { running: 0, review: 1, done: 2 };

/** İlk kullanıcı mesajının ilk satırı — başlıkta görev özeti olarak kullanılır. */
export function firstTaskLine(session: Session): string {
  for (const m of session.messages) {
    if (m.role !== 'user') continue;
    const line = String(m.content ?? '')
      .split('\n')[0]
      .trim();
    if (line) return line;
  }
  return '';
}

function firstLine(content: string): string {
  return (
    String(content ?? '')
      .split('\n')
      .map((x) => x.trim())
      .find(Boolean) ?? ''
  );
}

/** Onay kartının kısa önizlemesi: araç adı + gerçek hedef (yol/komut/URL). */
export function approvalPreview(p: PendingApproval): string {
  let target = '';
  for (const key of ['path', 'command', 'url', 'target'] as const) {
    const raw = p.call?.args?.[key];
    if (typeof raw === 'string' && raw.trim()) {
      target = raw.trim();
      break;
    }
  }
  return target ? `${p.call.name} ${target}` : p.call.name;
}

function lastMessageTs(messages: readonly Message[]): number {
  return messages.length > 0 ? (messages[messages.length - 1].timestamp ?? 0) : 0;
}

/**
 * Oturumlardan ajan kartları üretir.
 *
 * Durum önceliği: çalışan aktivite/streaming → **çalışıyor**; bekleyen onay →
 * **inceleme**; diğerleri → **tamamlandı**. Sıralama aynı önceliği izler,
 * kendi içinde en yeni aktivite önce gelir.
 */
export function buildAgentCards(input: AgentManagerInput): AgentCardData[] {
  const { sessions, activities, streaming, pending, now } = input;
  const cards: AgentCardData[] = [];

  for (const s of sessions) {
    const activity = activities[s.id];
    const isRunning = Boolean(activity) || streaming[s.id] === true;
    const pendingList = pending[s.id] ?? [];
    const status: AgentCardStatus = isRunning
      ? 'running'
      : pendingList.length > 0
        ? 'review'
        : 'done';

    const todo = deriveTodoState(s.messages);
    const files = collectChangedFiles(s.messages);
    const artifacts = collectSnapshots(s.messages).length + collectImages(s.messages).length;

    const startedAt =
      activity?.startedAt ??
      (streaming[s.id] === true
        ? s.updatedAt
        : status === 'review'
          ? pendingList[0]?.createdAt
          : null);

    cards.push({
      sessionId: s.id,
      name: s.name || firstTaskLine(s) || s.id.slice(0, 8),
      task: firstTaskLine(s),
      status,
      phase: activity?.phase ?? null,
      toolTarget: activity?.tool?.target ?? null,
      startedAt: startedAt ?? null,
      elapsedMs: status === 'running' && startedAt ? Math.max(0, now - startedAt) : null,
      pendingCount: pendingList.length,
      pendingPreview: pendingList.slice(0, 3).map(approvalPreview),
      model: s.model || '',
      agentMode: s.agentMode,
      stepsTotal: todo.items.length,
      stepsDone: todo.items.filter((it) => it.done).length,
      filesChanged: files.length,
      artifactCount: artifacts,
      lastActivityAt: Math.max(
        s.updatedAt ?? 0,
        lastMessageTs(s.messages),
        activity?.updatedAt ?? 0,
      ),
    });
  }

  return cards.sort((a, b) => {
    const rank = STATUS_RANK[a.status] - STATUS_RANK[b.status];
    if (rank !== 0) return rank;
    const anchor = (c: AgentCardData) =>
      c.status === 'running' ? (c.startedAt ?? 0) : c.lastActivityAt;
    return anchor(b) - anchor(a);
  });
}

/** Filtre sayıları — kart listesi üzerinden tek kaynak. */
export function countByStatus(cards: readonly AgentCardData[]): Record<AgentFilter, number> {
  let running = 0;
  let review = 0;
  for (const c of cards) {
    if (c.status === 'running') running++;
    else if (c.status === 'review') review++;
  }
  return { all: cards.length, running, review };
}

export function filterAgentCards(
  cards: readonly AgentCardData[],
  filter: AgentFilter,
): AgentCardData[] {
  return filter === 'all' ? [...cards] : cards.filter((c) => c.status === filter);
}

/**
 * Canlı aktivite akışı: araç sonuçları, bekleyen onaylar ve çalışan ajan fazı.
 * Hepsi gerçek oturum verisinden gelir; saatler mesaj/onay zaman damgasıdır.
 */
export function buildActivityFeed(input: AgentManagerInput, limit = FEED_LIMIT): ActivityFeedRow[] {
  const { sessions, activities, pending } = input;
  const rows: ActivityFeedRow[] = [];

  for (const s of sessions) {
    for (const m of s.messages) {
      if (m.role !== 'system' || !m.toolName) continue;
      rows.push({
        id: m.id || `${s.id}-${m.timestamp}-${m.toolName}`,
        ts: m.timestamp ?? 0,
        sessionId: s.id,
        sessionName: s.name || firstTaskLine(s) || s.id.slice(0, 8),
        kind: 'tool',
        tool: m.toolName,
        phase: null,
        target: null,
        text: firstLine(m.content),
      });
    }
    for (const p of pending[s.id] ?? []) {
      rows.push({
        id: `approval-${p.id}`,
        ts: p.createdAt ?? 0,
        sessionId: s.id,
        sessionName: s.name || firstTaskLine(s) || s.id.slice(0, 8),
        kind: 'approval',
        tool: p.call.name,
        phase: null,
        target: null,
        text: approvalPreview(p),
      });
    }
    const activity = activities[s.id];
    if (activity) {
      rows.push({
        id: `run-${activity.runId}`,
        ts: activity.updatedAt ?? activity.startedAt,
        sessionId: s.id,
        sessionName: s.name || firstTaskLine(s) || s.id.slice(0, 8),
        kind: 'run',
        tool: activity.tool?.name ?? null,
        phase: activity.phase,
        target: activity.tool?.target ?? null,
        text: '',
      });
    }
  }

  return rows.sort((a, b) => b.ts - a.ts).slice(0, Math.max(1, Math.min(limit, 100)));
}

/** `mm:ss` / `h:mm:ss` — çalışan kart süresi. */
export function formatDuration(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return '—';
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = total % 60;
  const mm = String(m).padStart(h > 0 ? 2 : 1, '0');
  const ss = String(sec).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** `HH:MM` — yerel saat (feed ve tamamlanan kartlar). */
export function formatClock(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
