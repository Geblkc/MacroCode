import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { useLocale, useT } from '../lib/i18n';
import type { TranslationKey } from '../lib/i18n';
import { stripSysMarks } from '../lib/sysMarks';
import { nextTabIndex } from '../lib/tabNav';
import { useSessionStore, isSessionArchived } from '../store/session';
import { useAgentActivityStore } from '../store/agentActivity';
import { useGitStore } from '../store/git';
import { useWorkspaceStore } from '../store/workspace';
import { summarizeWriteLocks } from '../lib/engine/writeLock';
import { useAllWriteLocks } from '../hooks/useWriteLockStore';
import { scopeKey, scopeOfSession } from '../lib/workspaceScope';
import type { AgentActivityPhase } from '../store/agentActivity';
import type { PendingApproval } from '../lib/engine/approvals';
import {
  buildActivityFeed,
  buildAgentCards,
  countByStatus,
  filterAgentCards,
  formatClock,
  formatDuration,
  formatTimeLabel,
  relativeTime,
  MAX_VISIBLE_CARDS,
  type ActivityFeedRow,
  type AgentCardData,
  type AgentFilter,
} from '../lib/agentManager';
import { Icon } from './icons';

interface Props {
  /** App'in oturum bazlı onay kuyruğu (canlı kaynak). */
  pendingBySession: Record<string, PendingApproval[]>;
  /** Kartı aç: aktif oturum yap + sohbet görünümüne geç. */
  onOpenSession: (sessionId: string) => void;
  /** Çalışan ajanı durdur (oturum kimliğiyle, aktif oturumdan bağımsız). */
  onAbort: (sessionId: string) => void;
  /** Çıktıları sağ dock'ta incele. */
  onInspectArtifacts: (sessionId: string) => void;
  onNewAgent: () => void;
  /** Açılış yüklemesi bitmediyse boş durum yerine yükleniyor gösterilir. */
  loading?: boolean;
}

const FILTERS: Array<{ id: AgentFilter; key: TranslationKey }> = [
  { id: 'all', key: 'agentManager.filter.all' },
  { id: 'running', key: 'agentManager.filter.running' },
  { id: 'review', key: 'agentManager.filter.review' },
  { id: 'done', key: 'agentManager.filter.done' },
];

/** Türetme gecikmesi — streaming her tokende oturum dizisini değiştirir. */
const DERIVE_THROTTLE_MS = 120;

const PHASE_KEY: Record<AgentActivityPhase, TranslationKey> = {
  preparing: 'agentActivity.preparing',
  thinking: 'agentActivity.thinking',
  writing: 'agentActivity.writing',
  tool: 'agentActivity.tool',
  awaiting_approval: 'agentActivity.awaitingApproval',
  retrying: 'agentActivity.retrying',
  finalizing: 'agentActivity.finalizing',
};

const MODE_KEY: Record<string, TranslationKey> = {
  build: 'mode.build',
  plan: 'mode.plan',
  ask: 'mode.ask',
};

const STATUS_KEY: Record<AgentCardData['status'], TranslationKey> = {
  running: 'agentManager.status.running',
  review: 'agentManager.status.review',
  done: 'agentManager.status.done',
};

interface CardProps {
  card: AgentCardData;
  now: number;
  onOpen: (sessionId: string) => void;
  onAbort: (sessionId: string) => void;
  onArtifacts: (sessionId: string) => void;
}

const AgentCardView = memo(function AgentCardView({
  card,
  now,
  onOpen,
  onAbort,
  onArtifacts,
}: CardProps) {
  const t = useT();
  const locale = useLocale();
  const pct = card.stepsTotal > 0 ? Math.round((card.stepsDone / card.stepsTotal) * 100) : null;
  const phaseLabel = card.phase ? t(PHASE_KEY[card.phase]) : '';
  const modeKey = card.agentMode ? (MODE_KEY[card.agentMode] ?? null) : null;

  return (
    <article className={`am-card ${card.status}`}>
      {/* Başlık: durum (nokta + etiket) · göreli zaman — prototip `.agent-card-head` */}
      <header className="am-card-head">
        <span className={`am-status ${card.status}`}>
          <i className="am-status-dot" aria-hidden="true" />
          {t(STATUS_KEY[card.status])}
        </span>
        <span className="am-card-time">
          {card.status === 'running'
            ? formatDuration(card.elapsedMs)
            : formatTimeLabel(relativeTime(card.lastActivityAt, now), locale, t)}
        </span>
      </header>

      {/* Görev başlığı: ilk kullanıcı mesajı; yoksa oturum adı. */}
      <p className="am-card-title" title={card.task || card.name}>
        {card.task || card.name}
      </p>

      {/* Meta: sağlayıcı · model · mod · dal (ham oturum verisi). */}
      <div className="am-card-meta">
        <span className="am-card-meta-text">
          {[card.provider, card.model || '—', modeKey ? t(modeKey) : null]
            .filter(Boolean)
            .join(' · ')}
        </span>
        {card.branch ? (
          <span className="am-branch" title={card.branch}>
            <Icon name="branch" size="sm" aria-hidden="true" />
            {card.branch}
          </span>
        ) : null}
      </div>

      {/* Adım ilerlemesi — prototip `.steps` (4px ince çubuk). */}
      {card.stepsTotal > 0 ? (
        <div
          className="am-progress"
          role="progressbar"
          aria-label={t('agentManager.stepsLabel')}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct ?? 0}
        >
          <i style={{ width: `${pct ?? 0}%` }} />
        </div>
      ) : null}

      {/* Çalışan ajanın gerçek fazı ve araç hedefi (yalnız çalışırken). */}
      {card.status === 'running' ? (
        <div className="am-step active">
          <i className="spin" aria-hidden="true" />
          <span>{phaseLabel || t('agentManager.status.running')}</span>
          {card.toolTarget ? <em title={card.toolTarget}>{card.toolTarget}</em> : null}
        </div>
      ) : null}

      {card.status === 'review' ? (
        <div className="am-review-callout">
          <Icon name="alert-triangle" size="sm" />
          <div>
            <b>{t('agentManager.pending', { count: card.pendingCount })}</b>
            <span title={card.pendingPreview.join(' · ')}>{card.pendingPreview.join(' · ')}</span>
          </div>
          <button type="button" className="ghost-btn" onClick={() => onOpen(card.sessionId)}>
            {t('agentManager.reviewOpen')}
          </button>
        </div>
      ) : null}

      {/* Altlık: adım · dosya · mesaj sayıları ve aksiyonlar. */}
      <footer className="am-card-foot">
        {card.stepsTotal > 0 ? (
          <span title={t('artifacts.progress', { done: card.stepsDone, total: card.stepsTotal })}>
            <Icon name="list-checks" size="sm" aria-hidden="true" />
            {t('agentManager.stepsUnit', { count: card.stepsTotal })}
          </span>
        ) : null}
        <span title={t('agentManager.filesUnit', { count: card.filesChanged })}>
          <Icon name="file-code" size="sm" aria-hidden="true" />
          {t('agentManager.filesUnit', { count: card.filesChanged })}
        </span>
        {card.artifactCount > 0 ? (
          <span title={t('agentManager.artifactsUnit', { count: card.artifactCount })}>
            <Icon name="image" size="sm" aria-hidden="true" />
            {t('agentManager.artifactsUnit', { count: card.artifactCount })}
          </span>
        ) : null}
        <span title={t('sidebar.messageCountShort', { count: card.messageCount })}>
          <Icon name="message" size="sm" aria-hidden="true" />
          {card.messageCount}
        </span>
        <span className="am-card-actions">
          <button
            type="button"
            className="ghost-btn"
            onClick={() => onOpen(card.sessionId)}
            aria-label={`${t('agentManager.open')} — ${card.name}`}
          >
            {t('agentManager.open')}
          </button>
          <button
            type="button"
            className="ghost-btn"
            onClick={() => onArtifacts(card.sessionId)}
            aria-label={`${t('agentManager.artifactsBtn')} — ${card.name}`}
          >
            {t('agentManager.artifactsBtn')}
          </button>
          {card.status === 'running' ? (
            <button
              type="button"
              className="ghost-btn"
              onClick={() => onAbort(card.sessionId)}
              aria-label={`${t('agentManager.abort')} — ${card.name}`}
            >
              {t('agentManager.abort')}
            </button>
          ) : null}
        </span>
      </footer>
    </article>
  );
});

/**
 * Agent Manager görünümü — tüm oturumları ajan kartı olarak gösterir.
 *
 * Veri: oturumlar + `agentActivity` + streaming bayrağı + App'in canlı onay
 * kuyruğu. Durum/ilerleme/saat uydurulmaz; çalışan ajan iptali oturum
 * kimliğiyle yapılır (aktif oturumdan bağımsız).
 */
export default function AgentManager({
  pendingBySession,
  onOpenSession,
  onAbort,
  onInspectArtifacts,
  onNewAgent,
  loading = false,
}: Props) {
  const t = useT();
  const sessions = useSessionStore((s) => s.sessions);
  const streaming = useSessionStore((s) => s.streamingSessions);
  const activities = useAgentActivityStore((s) => s.activities);
  const wsRoot = useWorkspaceStore((s) => s.root);
  const branch = useGitStore((s) => s.info?.branch ?? null);
  // C2 — kök bazlı global kilit özeti (aktif oturumdan bağımsız).
  const writeLocks = useAllWriteLocks();
  const lock = useMemo(() => {
    if (writeLocks.length === 0) return null;
    const summary = summarizeWriteLocks(writeLocks);
    return summary.held > 0 || summary.waiting > 0 ? summary : null;
  }, [writeLocks]);
  const [filter, setFilter] = useState<AgentFilter>('all');
  const [expanded, setExpanded] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const filterBtnRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const hasRunning = Object.keys(activities).length > 0;
  useEffect(() => {
    if (!hasRunning) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [hasRunning]);

  /** Türetme girdileri — `now` hariç (sadece gerçek veri değişiminde çalışsın). */
  const base = useMemo(
    () => ({
      // Kapsam filtresi: varsayılan olarak yalnız açık klasörün ajanları
      // gösterilir. Başka klasördeki koşular buradan **çalıştırılamaz**
      // (Adım 7 kapısı), dolayısıyla kart göstermenin de anlamı yok.
      sessions: sessions.filter(
        (s) => !isSessionArchived(s) && scopeKey(scopeOfSession(s)) === scopeKey(wsRoot),
      ),
      activities,
      streaming,
      pending: pendingBySession,
      branch,
    }),
    [sessions, activities, streaming, pendingBySession, wsRoot, branch],
  );

  /**
   * Faz 6: türetme throttle'u. Streaming her token'da oturum dizisini
   * değiştirir; kartlar/akış 120ms'de bir yeniden hesaplanır.
   */
  const [derived, setDerived] = useState<{
    cards: AgentCardData[];
    feed: ActivityFeedRow[];
  }>(() => ({
    cards: buildAgentCards({ ...base, now: Date.now() }),
    feed: buildActivityFeed({ ...base, now: Date.now() }),
  }));

  useEffect(() => {
    const id = window.setTimeout(() => {
      setDerived({
        cards: buildAgentCards({ ...base, now: Date.now() }),
        feed: buildActivityFeed({ ...base, now: Date.now() }),
      });
    }, DERIVE_THROTTLE_MS);
    return () => window.clearTimeout(id);
  }, [base]);

  const cards = derived.cards;
  const counts = useMemo(() => countByStatus(cards), [cards]);
  const filtered = useMemo(() => filterAgentCards(cards, filter), [cards, filter]);
  const shown = expanded ? filtered : filtered.slice(0, MAX_VISIBLE_CARDS);
  const feed = derived.feed;

  /** Faz 6: filtre şeridi klavyeyle gezinilebilir (↑↓←→ / Home / End). */
  const onFilterKeyDown = useCallback((e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const next = nextTabIndex(e.key, index, FILTERS.length);
    if (next < 0) return;
    e.preventDefault();
    setFilter(FILTERS[next].id);
    setExpanded(false);
    filterBtnRefs.current[next]?.focus();
  }, []);

  return (
    <div className="agent-manager">
      <header className="am-head">
        <div className="am-head-title">
          <h1>{t('agentManager.title')}</h1>
          <p>{t('agentManager.sub')}</p>
        </div>
        {/* C2 — kök bazlı global yazma kilidi: bu ekrandan da görünür. */}
        {lock ? (
          <span className="team-bar-lock am-lock" title={t('team.lockHint')}>
            <Icon name="circle-dot" size="sm" aria-hidden="true" />
            {lock.held > 0 ? t('team.lockHeld') : t('team.lockWaiting')}
            {lock.label ? <span className="team-bar-lock-owner">{lock.label}</span> : null}
            {lock.waiting > 0 ? <span className="team-bar-lock-wait">+ {lock.waiting}</span> : null}
            {lock.roots.length > 1 ? (
              <span className="team-bar-lock-wait">· {lock.roots.length}</span>
            ) : null}
          </span>
        ) : null}
        <button type="button" className="btn btn-primary am-new" onClick={onNewAgent}>
          <Icon name="plus" size="sm" aria-hidden="true" />
          {t('agentManager.newAgent')}
        </button>
      </header>

      <div className="am-scroll" id="am-content" role="tabpanel" tabIndex={0}>
        <div className="am-inner">
          {/* Filtre şeridi — prototip `.agents-filters` (dört gerçek sayaç). */}
          <div className="am-filter" role="tablist" aria-label={t('agentManager.title')}>
            {FILTERS.map((f, i) => (
              <button
                key={f.id}
                type="button"
                role="tab"
                id={`am-filter-${f.id}`}
                aria-selected={filter === f.id}
                aria-controls="am-content"
                tabIndex={filter === f.id ? 0 : -1}
                className={filter === f.id ? 'active' : ''}
                onClick={() => {
                  setFilter(f.id);
                  setExpanded(false);
                }}
                onKeyDown={(e) => onFilterKeyDown(e, i)}
                ref={(el) => {
                  filterBtnRefs.current[i] = el;
                }}
              >
                {t(f.key)} <span>{counts[f.id]}</span>
              </button>
            ))}
          </div>

          {loading && cards.length === 0 ? (
            <div className="am-empty">
              <i className="spin" aria-hidden="true" />
              <b>{t('agentManager.loading')}</b>
            </div>
          ) : cards.length === 0 ? (
            <div className="am-empty">
              <Icon name="cpu" size="lg" aria-hidden="true" />
              <b>{t('agentManager.empty')}</b>
              <span>{t('agentManager.emptyHint')}</span>
              <button type="button" className="btn btn-primary" onClick={onNewAgent}>
                <Icon name="plus" size="sm" aria-hidden="true" />
                {t('agentManager.newAgent')}
              </button>
            </div>
          ) : (
            <>
              <div className="am-grid" aria-label={t('agentManager.title')}>
                {shown.map((card) => (
                  <AgentCardView
                    key={card.sessionId}
                    card={card}
                    now={now}
                    onOpen={onOpenSession}
                    onAbort={onAbort}
                    onArtifacts={onInspectArtifacts}
                  />
                ))}
              </div>
              {filtered.length > shown.length ? (
                <button
                  type="button"
                  className="ghost-btn am-more"
                  onClick={() => setExpanded(true)}
                >
                  {t('agentManager.showMore', { count: filtered.length - shown.length })}
                </button>
              ) : null}
            </>
          )}

          <section className="am-feed" aria-label={t('agentManager.feedTitle')}>
            <div className="am-feed-head">
              <span>{t('agentManager.feedTitle')}</span>
              {hasRunning ? (
                <span className="am-live">
                  <i className="pulse-dot" aria-hidden="true" />
                  {t('agentManager.feedLive')}
                </span>
              ) : null}
            </div>
            {feed.length === 0 ? (
              <p className="am-feed-empty">{t('agentManager.feedEmpty')}</p>
            ) : (
              <div className="am-feed-rows">
                {feed.map((row) => {
                  const label =
                    row.kind === 'run'
                      ? [row.phase ? t(PHASE_KEY[row.phase]) : '', row.target ?? row.tool ?? '']
                          .filter(Boolean)
                          .join(' · ')
                      : stripSysMarks(row.text) || row.tool || '';
                  return (
                    <div key={row.id} className="am-feed-row">
                      <span className="am-feed-time">{formatClock(row.ts)}</span>
                      <span className={`am-badge ${row.kind}`}>
                        {row.kind === 'tool'
                          ? (row.tool ?? 'tool')
                          : t(
                              row.kind === 'approval'
                                ? 'agentManager.badgeApproval'
                                : 'agentManager.badgeRun',
                            )}
                      </span>
                      <button
                        type="button"
                        className="am-feed-text"
                        title={label}
                        onClick={() => onOpenSession(row.sessionId)}
                      >
                        <b>{row.sessionName}</b> · {label}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
