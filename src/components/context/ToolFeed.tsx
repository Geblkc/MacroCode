import { useMemo, useState } from 'react';
import { useT } from '../../lib/i18n';
import type { TranslationKey } from '../../lib/i18n';
import { copyText } from '../../lib/clipboard';
import { showToast } from '../../lib/toast';
import { formatClock, formatDuration } from '../../lib/agentManager';
import { useDockStore } from '../../store/dock';
import type { AgentToolEvent, ToolLane } from '../../lib/sessionInsights';
import { Icon, type IconName } from '../icons';

type LaneFilter = 'all' | ToolLane;

interface Props {
  /** Bu turun olayları (kronolojik). */
  events: AgentToolEvent[];
  /** Şu an çalışan araç kimliği; satırda spinner göstermek için. */
  liveId?: string;
}

interface FeedGroup extends AgentToolEvent {
  count: number;
}

const FILTERS: Array<{ id: LaneFilter; labelKey: TranslationKey }> = [
  { id: 'all', labelKey: 'context.live.lane.all' },
  { id: 'read', labelKey: 'context.live.lane.read' },
  { id: 'write', labelKey: 'context.live.lane.write' },
  { id: 'exec', labelKey: 'context.live.lane.exec' },
];

const LANE_ICON: Record<ToolLane, IconName> = {
  read: 'eye',
  write: 'pencil',
  exec: 'terminal',
};

const STATUS_KEY: Record<AgentToolEvent['status'], TranslationKey> = {
  pending: 'context.live.status.pending',
  ok: 'context.live.status.ok',
  err: 'context.live.status.err',
  proposed: 'context.live.status.proposed',
};

/** En yeni üstte; ardışık aynı hedef tek satırda `×N` ile toplanır. */
function groupEvents(events: AgentToolEvent[]): FeedGroup[] {
  const groups: FeedGroup[] = [];
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const event = events[i];
    const head = groups[groups.length - 1];
    if (head && head.lane === event.lane && head.target === event.target) {
      head.count += 1;
      continue;
    }
    groups.push({ ...event, count: 1 });
  }
  return groups;
}

function StatusMark({ status, running }: { status: AgentToolEvent['status']; running: boolean }) {
  if (running) return <i className="spin ctx-event-spin" aria-hidden="true" />;
  if (status === 'err') return <Icon name="x" size="sm" className="is-err" />;
  if (status === 'ok') return <Icon name="check" size="sm" />;
  if (status === 'proposed') return <Icon name="circle-dot" size="sm" />;
  return <Icon name="clock" size="sm" />;
}

export default function ToolFeed({ events, liveId }: Props) {
  const t = useT();
  const [lane, setLane] = useState<LaneFilter>('all');
  const [limit, setLimit] = useState(80);

  const counts = useMemo(() => {
    const out: Record<LaneFilter, number> = {
      all: events.length,
      read: 0,
      write: 0,
      exec: 0,
    };
    for (const event of events) out[event.lane] += 1;
    return out;
  }, [events]);

  const groups = useMemo(() => {
    const visible = lane === 'all' ? events : events.filter((event) => event.lane === lane);
    return groupEvents(visible);
  }, [events, lane]);

  const copy = (text: string) => {
    void copyText(text).then((ok) => {
      showToast(ok ? t('common.copied') : t('common.copyFailed'), ok ? 'ok' : 'err');
    });
  };

  if (events.length === 0) {
    return (
      <div className="ctx-feed-empty">
        <p>{t('context.live.empty')}</p>
        <span>{t('context.live.emptyHint')}</span>
      </div>
    );
  }

  const shown = groups.slice(0, limit);

  return (
    <div className="ctx-feed">
      <div className="ctx-filters" role="group" aria-label={t('context.live.filterAria')}>
        {FILTERS.map((filter) => (
          <button
            key={filter.id}
            type="button"
            className={`ctx-filter${lane === filter.id ? ' active' : ''}`}
            aria-pressed={lane === filter.id}
            onClick={() => setLane(filter.id)}
          >
            <span>{t(filter.labelKey)}</span>
            <span className="ctx-filter-count">{counts[filter.id]}</span>
          </button>
        ))}
      </div>

      <ul className="ctx-events">
        {shown.length === 0 ? (
          <li className="ctx-feed-empty">
            <p>{t('context.live.filterEmpty')}</p>
          </li>
        ) : null}
        {shown.map((group) => {
          const running = group.status === 'pending' && group.id === liveId;
          const isCommand = group.lane === 'exec';
          const secondary = isCommand
            ? [t('context.live.command'), group.ms !== undefined ? formatDuration(group.ms) : '']
                .filter(Boolean)
                .join(' · ')
            : group.dir;
          return (
            <li className={`ctx-event lane-${group.lane} status-${group.status}`} key={group.id}>
              <button
                type="button"
                className="ctx-event-main"
                title={isCommand ? t('context.live.copyCommand') : t('context.live.copyPath')}
                onClick={() => copy(group.target)}
              >
                <Icon name={LANE_ICON[group.lane]} size="sm" className="ctx-event-lane" />
                <span className="ctx-event-copy">
                  <span className="ctx-event-name">
                    <span className="ctx-event-file" title={group.target}>
                      {group.name || group.target}
                    </span>
                    {group.count > 1 ? (
                      <span className="ctx-event-count">×{group.count}</span>
                    ) : null}
                  </span>
                  {secondary ? (
                    <span className="ctx-event-dir" title={secondary}>
                      {secondary}
                    </span>
                  ) : null}
                </span>
                <span className="ctx-event-meta">
                  <time className="ctx-event-time">{formatClock(group.ts)}</time>
                  <StatusMark status={group.status} running={running} />
                  <span className="sr-only">{t(STATUS_KEY[group.status])}</span>
                </span>
              </button>
              {group.lane === 'write' || group.lane === 'exec' ? (
                <button
                  type="button"
                  className="ctx-event-jump"
                  title={
                    group.lane === 'write'
                      ? t('context.live.openChanges')
                      : t('context.live.openTerminal')
                  }
                  aria-label={
                    group.lane === 'write'
                      ? t('context.live.openChanges')
                      : t('context.live.openTerminal')
                  }
                  onClick={() =>
                    useDockStore.getState().setTab(group.lane === 'write' ? 'changes' : 'terminal')
                  }
                >
                  <Icon name="chevron-right" size="sm" />
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>

      {groups.length > limit ? (
        <button type="button" className="ctx-more" onClick={() => setLimit((n) => n + 80)}>
          {t('context.live.showOlder')}
        </button>
      ) : null}
    </div>
  );
}
