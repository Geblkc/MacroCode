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
import type { TFn } from './i18n';
import { deriveTodoState } from './engine/tools/todo';
import { collectChangedFiles } from './sessionInsights';
import { collectImages, collectSnapshots } from './artifacts';

/** Başlangıçta gösterilen kart sayısı; fazlası "daha fazla göster" ile açılır. */
export const MAX_VISIBLE_CARDS = 50;
/** Aktivite akışındaki azami satır. */
export const FEED_LIMIT = 30;

export type AgentCardStatus = 'running' | 'review' | 'done';
export type AgentFilter = 'all' | 'running' | 'review' | 'done';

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
  provider: string;
  model: string;
  agentMode: AgentMode | undefined;
  /** Açık workspace'nin geçerli git dalı (yoksa null). */
  branch: string | null;
  stepsTotal: number;
  stepsDone: number;
  filesChanged: number;
  /** snapshot + mesaj eki (gerçek çıktı) sayısı. */
  artifactCount: number;
  /** Oturumdaki gerçek mesaj sayısı. */
  messageCount: number;
  lastActivityAt: number;
}

export interface AgentManagerInput {
  sessions: readonly Session[];
  activities: Record<string, AgentActivity>;
  streaming: Record<string, boolean>;
  pending: Record<string, readonly PendingApproval[]>;
  /** Git deposunun geçerli dalı (bilinmiyorsa null). */
  branch: string | null;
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
  const { sessions, activities, streaming, pending, branch, now } = input;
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
      provider: s.provider || '',
      model: s.model || '',
      agentMode: s.agentMode,
      branch,
      stepsTotal: todo.items.length,
      stepsDone: todo.items.filter((it) => it.done).length,
      filesChanged: files.length,
      artifactCount: artifacts,
      messageCount: s.messages.length,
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
  let done = 0;
  for (const c of cards) {
    if (c.status === 'running') running++;
    else if (c.status === 'review') review++;
    else done++;
  }
  return { all: cards.length, running, review, done };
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

/**
 * Kart başlığındaki zaman etiketi — prototip `.turn-time` (`şimdi`, `12:38`,
 * `Dün`, `Pzt`).
 *
 * Sınıflandırma saf tutulur; metin biçimlendirmesi `formatTimeLabel` ile
 * locale'e göre yapılır. Tüm sınırlar **takvim gününe** göredir, sabit 24
 * saatlik dilimlere göre değil (gece yarısını doğru kesmek için).
 */
export type TimeLabel =
  | { kind: 'now' }
  | { kind: 'minutes'; count: number }
  | { kind: 'clock'; ts: number }
  | { kind: 'yesterday' }
  | { kind: 'weekday'; ts: number }
  | { kind: 'date'; ts: number };

const MINUTE_MS = 60_000;

/** İki zaman damgası arasındaki takvim günü farkı (yerel saat). */
function dayDiff(ts: number, now: number): number {
  const a = new Date(ts);
  const b = new Date(now);
  a.setHours(0, 0, 0, 0);
  b.setHours(0, 0, 0, 0);
  return Math.round((b.getTime() - a.getTime()) / 86_400_000);
}

export function relativeTime(ts: number, now: number): TimeLabel {
  if (!Number.isFinite(ts) || ts <= 0) return { kind: 'clock', ts: now };
  const age = now - ts;
  if (age < MINUTE_MS) return { kind: 'now' };
  const days = dayDiff(ts, now);
  if (days >= 7) return { kind: 'date', ts };
  // Bugün: 0–59 dk dakika, sonrası saat.
  if (days === 0)
    return age < 60 * MINUTE_MS
      ? { kind: 'minutes', count: Math.floor(age / MINUTE_MS) }
      : { kind: 'clock', ts };
  if (days === 1) return { kind: 'yesterday' };
  return { kind: 'weekday', ts };
}

/**
 * `TimeLabel` → görünen metin. `t` çeviri fonksiyonu, `locale` hafta günü ve
 * tarih biçimi için `Intl`'e verilir (elle yazılmış gün adı tablosu yok).
 */
export function formatTimeLabel(label: TimeLabel, locale: string, translate: TFn): string {
  switch (label.kind) {
    case 'now':
      return translate('time.now');
    case 'minutes':
      return translate('time.minutesAgo', { count: label.count });
    case 'clock':
      return formatClock(label.ts);
    case 'yesterday':
      return translate('sidebar.group.yesterday');
    case 'weekday':
      return intlFormat(label.ts, locale, { weekday: 'short' });
    case 'date':
      return intlFormat(label.ts, locale, { day: 'numeric', month: 'short' });
  }
}

function intlFormat(ts: number, locale: string, options: Intl.DateTimeFormatOptions): string {
  try {
    return new Intl.DateTimeFormat(locale, options).format(new Date(ts));
  } catch {
    // Geçersiz locale → sayısal yedek (metin uydurulmaz).
    return formatClock(ts);
  }
}
