import { useMemo } from 'react';
import { useT } from '../../lib/i18n';
import { formatClock, formatDuration } from '../../lib/agentManager';
import type { AgentActivity } from '../../store/agentActivity';
import type { SessionInsights } from '../../lib/sessionInsights';
import { Icon } from '../icons';
import LiveNow from './LiveNow';
import ToolFeed from './ToolFeed';

interface Props {
  insights: SessionInsights;
  activity: AgentActivity | null;
  /** Panel görünür mü; `false` iken canlı sayaç tick atmaz. */
  active?: boolean;
}

/** Bağlam panelinin canlı bölümü: şu an, tick şeridi, feed ve tur özeti. */
export default function LiveRun({ insights, activity, active }: Props) {
  const t = useT();
  const current = insights.currentTurn;

  const events = useMemo(() => {
    if (!current) return [];
    return insights.toolEvents.filter((event) => event.turnId === current.id);
  }, [insights.toolEvents, current]);

  const previous = useMemo(() => {
    const list = current ? insights.turns.slice(0, -1) : insights.turns;
    return [...list]
      .reverse()
      .filter((turn) => turn.events > 0)
      .slice(0, 5);
  }, [insights.turns, current]);

  const ticks = events.slice(-40);
  const span = current?.ms !== undefined ? formatDuration(current.ms) : '';

  return (
    <section className="ctx-live" aria-label={t('context.live.title')}>
      {activity ? <LiveNow activity={activity} active={active} /> : null}

      {events.length > 0 ? (
        <div className="ctx-ribbon-row">
          <span className="ctx-ribbon" aria-hidden="true">
            {ticks.map((event, index) => (
              <span
                key={event.id}
                className={`ctx-tick lane-${event.lane}${
                  event.status === 'err' ? ' is-err' : ''
                }${index === ticks.length - 1 && event.id === activity?.tool?.id ? ' is-now' : ''}`}
              />
            ))}
          </span>
          <span className="ctx-ribbon-meta">
            {t('context.live.eventsSpan', { count: events.length, time: span })}
          </span>
        </div>
      ) : null}

      <ToolFeed events={events} liveId={activity?.tool?.id} />

      {current && current.events > 0 ? (
        <p className="ctx-turn-summary">
          {t('context.live.summary', {
            counts: t('context.live.turnCounts', {
              read: current.read,
              write: current.write,
              exec: current.exec,
            }),
            time: span,
          })}
        </p>
      ) : null}

      {previous.length > 0 ? (
        <details className="ctx-prev">
          <summary className="ctx-section-head">
            <Icon name="clock" size="sm" />
            <span>{t('context.live.previous')}</span>
            <span className="ctx-section-meta">{previous.length}</span>
            <Icon name="chevron-down" size="sm" className="ctx-chevron" />
          </summary>
          <ul className="ctx-prev-list">
            {previous.map((turn) => (
              <li key={turn.id}>
                <span className="ctx-prev-time">{formatClock(turn.startedAt)}</span>
                <span className="ctx-prev-counts">
                  {t('context.live.turnCounts', {
                    read: turn.read,
                    write: turn.write,
                    exec: turn.exec,
                  })}
                </span>
                <span className="ctx-prev-span">
                  {turn.ms !== undefined ? formatDuration(turn.ms) : ''}
                </span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}
