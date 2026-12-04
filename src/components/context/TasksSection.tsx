import { useState } from 'react';
import { useT } from '../../lib/i18n';
import type { SessionTasks } from '../../lib/sessionInsights';
import { Icon } from '../icons';

interface Props {
  tasks: SessionTasks;
}

const COLLAPSED = 6;

/** Görev listesi — kart değil, ince bir bölüm. */
export default function TasksSection({ tasks }: Props) {
  const t = useT();
  const [expanded, setExpanded] = useState(false);
  const percent = tasks.total > 0 ? Math.round((tasks.done / tasks.total) * 100) : 0;
  const shown = expanded ? tasks.items : tasks.items.slice(0, COLLAPSED);

  return (
    <section className="ctx-section ctx-tasks">
      <h3 className="ctx-section-head">
        <Icon name="list-checks" size="sm" />
        <span>{t('context.tasks')}</span>
        {tasks.total > 0 ? (
          <span className="ctx-section-meta">
            {tasks.done}/{tasks.total}
          </span>
        ) : null}
      </h3>

      {tasks.total === 0 ? (
        <p className="ctx-hint">{t('context.noTasks')}</p>
      ) : (
        <div className="ctx-section-body">
          <span className="ctx-meter ctx-task-meter" aria-hidden="true">
            <span className="ctx-fill" style={{ width: `${percent}%` }} />
          </span>
          <ul className="ctx-tasks-list">
            {shown.map((item) => (
              <li key={item.id} className={item.done ? 'done' : ''}>
                <span className="ctx-check" aria-hidden="true">
                  {item.done ? <Icon name="check" size="sm" /> : null}
                </span>
                <span className="ctx-task-text">{item.text}</span>
                <code>{item.id}</code>
              </li>
            ))}
          </ul>
          {tasks.items.length > COLLAPSED ? (
            <button
              type="button"
              className="ctx-more ctx-more-start"
              aria-expanded={expanded}
              onClick={() => setExpanded((value) => !value)}
            >
              {expanded ? t('context.live.showFewerTasks') : t('context.live.showAllTasks')}
            </button>
          ) : null}
        </div>
      )}
    </section>
  );
}
