import { useMemo } from 'react';
import { useT } from '@/i18n';
import { abortStream } from '@/lib/chat';
import { providerLabel } from '@/lib/providers';
import { useSessionStore } from '@/store/session';
import { useUiStore } from '@/store/ui';
import { Icon } from './Icon';
import { Sheet } from './Sheet';

function relativeTime(ts: number, locale: string): string {
  try {
    const diff = Date.now() - ts;
    const mins = Math.round(diff / 60000);
    if (mins < 1) return locale === 'tr' ? 'şimdi' : 'now';
    const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
    if (mins < 60) return rtf.format(-mins, 'minute');
    const hours = Math.round(mins / 60);
    if (hours < 24) return rtf.format(-hours, 'hour');
    return rtf.format(-Math.round(hours / 24), 'day');
  } catch {
    return new Date(ts).toLocaleDateString();
  }
}

export function SessionsDrawer() {
  const t = useT();
  const open = useUiStore((s) => s.sessionsOpen);
  const setOpen = useUiStore((s) => s.setSessionsOpen);
  const sessions = useSessionStore((s) => s.sessions);
  const activeId = useSessionStore((s) => s.activeId);
  const streaming = useSessionStore((s) => s.streaming);
  const streamingSessionId = useSessionStore((s) => s.streamingSessionId);

  const sorted = useMemo(() => [...sessions].sort((a, b) => b.updatedAt - a.updatedAt), [sessions]);
  const locale = typeof navigator !== 'undefined' ? navigator.language : 'tr';

  const onDelete = (id: string) => {
    if (!window.confirm(`${t('chat.deleteTitle')}\n\n${t('chat.deleteText')}`)) return;
    if (streaming && streamingSessionId === id) abortStream();
    useSessionStore.getState().deleteSession(id);
  };

  return (
    <Sheet open={open} onClose={() => setOpen(false)} title={t('chat.sessions')}>
      <button
        type="button"
        className="btn btn--primary btn--block"
        onClick={() => {
          useSessionStore.getState().createSession();
          setOpen(false);
        }}
      >
        <Icon name="plus" size={18} />
        {t('chat.new')}
      </button>

      {sorted.length === 0 ? (
        <p className="sheet-empty">{t('chat.noSessions')}</p>
      ) : (
        <ul className="session-list">
          {sorted.map((s) => {
            const active = s.id === (activeId ?? sessions[0]?.id);
            const lastText = s.messages[s.messages.length - 1]?.content ?? '';
            return (
              <li key={s.id}>
                <div className={`session-item${active ? ' is-active' : ''}`}>
                  <button
                    type="button"
                    className="session-item-main"
                    onClick={() => {
                      useSessionStore.getState().setActive(s.id);
                      setOpen(false);
                    }}
                  >
                    <span className="session-item-title">{s.name || t('chat.untitled')}</span>
                    <span className="session-item-sub">
                      {providerLabel(s.provider)} · {s.model} · {relativeTime(s.updatedAt, locale)}
                    </span>
                    {lastText && <span className="session-item-preview">{lastText}</span>}
                  </button>
                  <button
                    type="button"
                    className="icon-button icon-button--danger"
                    onClick={() => onDelete(s.id)}
                    aria-label={`${t('common.delete')} — ${s.name || t('chat.untitled')}`}
                  >
                    <Icon name="trash" size={18} />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </Sheet>
  );
}
