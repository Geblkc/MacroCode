import { useEffect, useMemo, useRef } from 'react';
import { useT } from '@/i18n';
import { abortStream, regenerate, sendMessage } from '@/lib/chat';
import { providerLabel } from '@/lib/providers';
import { useSessionStore } from '@/store/session';
import { useSettingsStore } from '@/store/settings';
import { useUiStore } from '@/store/ui';
import { Composer } from './Composer';
import { Icon } from './Icon';
import { MessageBubble } from './MessageBubble';

export function ChatScreen() {
  const t = useT();
  const sessions = useSessionStore((s) => s.sessions);
  const activeId = useSessionStore((s) => s.activeId);
  const streaming = useSessionStore((s) => s.streaming);
  const streamingMessageId = useSessionStore((s) => s.streamingMessageId);
  const configured = useSettingsStore((s) => s.configured);
  const keysLoaded = useSettingsStore((s) => s.keysLoaded);
  const setSessionsOpen = useUiStore((s) => s.setSessionsOpen);
  const setSettingsOpen = useUiStore((s) => s.setSettingsOpen);
  const setModelPickerOpen = useUiStore((s) => s.setModelPickerOpen);
  const showToast = useUiStore((s) => s.showToast);

  const session = sessions.find((s) => s.id === activeId) ?? sessions[0] ?? null;
  const scrollRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);

  const messages = session?.messages ?? [];
  const lastContent = messages[messages.length - 1]?.content ?? '';
  const lastReasoning = messages[messages.length - 1]?.reasoning ?? '';
  const lastError = messages[messages.length - 1]?.error ?? '';

  // Oturum değişince en alta kaydır
  useEffect(() => {
    stickRef.current = true;
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [session?.id]);

  // Yeni içerik/akış geldikçe kullanıcı en alttaysa takip et
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !stickRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [messages.length, lastContent, lastReasoning, lastError, streaming]);

  const needsKey = Boolean(
    session && session.provider !== 'ollama' && keysLoaded && !configured[session.provider],
  );

  const handleSend = (text: string): boolean => {
    const current = useSessionStore.getState().activeSession();
    const provider = current?.provider ?? useSettingsStore.getState().provider;
    if (provider !== 'ollama' && !useSettingsStore.getState().hasKey(provider)) {
      showToast(t('chat.needKeyTitle'));
      setSettingsOpen(true);
      return false;
    }
    stickRef.current = true;
    void sendMessage(text).then((outcome) => {
      if (outcome === 'noKey') {
        showToast(t('chat.needKeyTitle'));
        setSettingsOpen(true);
      }
    });
    return true;
  };

  const handleRegenerate = () => {
    stickRef.current = true;
    void regenerate().then((outcome) => {
      if (outcome === 'noKey') {
        showToast(t('chat.needKeyTitle'));
        setSettingsOpen(true);
      }
    });
  };

  const modelLabel = useMemo(() => {
    if (!session) return '';
    const found = providerLabel(session.provider);
    return `${found} · ${session.model}`;
  }, [session]);

  const canRegenerate =
    !streaming &&
    messages.length > 0 &&
    messages[messages.length - 1].role === 'assistant' &&
    messages.some((m) => m.role === 'user');

  return (
    <section className="screen screen--chat" aria-label={t('nav.chat')}>
      <header className="topbar">
        <button
          type="button"
          className="icon-button"
          onClick={() => setSessionsOpen(true)}
          aria-label={t('a11y.openSessions')}
        >
          <Icon name="menu" />
        </button>
        <div className="topbar-center">
          <span className="brand-mark" aria-hidden="true">
            m&lt;
          </span>
          <div className="topbar-titles">
            <span className="topbar-title">{session?.name || t('chat.untitled')}</span>
            <button
              type="button"
              className="model-chip"
              onClick={() => setModelPickerOpen(true)}
              aria-label={t('a11y.modelPicker')}
            >
              <span className="model-dot" data-provider={session?.provider ?? 'anthropic'} />
              <span className="model-chip-text">{modelLabel}</span>
              <Icon name="chevron-down" size={14} />
            </button>
          </div>
        </div>
        <button
          type="button"
          className="icon-button"
          onClick={() => useSessionStore.getState().createSession()}
          aria-label={t('a11y.newChat')}
        >
          <Icon name="plus" />
        </button>
        <button
          type="button"
          className="icon-button"
          onClick={() => setSettingsOpen(true)}
          aria-label={t('a11y.settings')}
        >
          <Icon name="settings" />
        </button>
      </header>

      <div
        ref={scrollRef}
        className="chat-scroll"
        onScroll={(e) => {
          const el = e.currentTarget;
          stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
        }}
      >
        {messages.length === 0 ? (
          <div className="empty-state">
            <div className="empty-orb" aria-hidden="true">
              <span>m&lt;</span>
            </div>
            <h1>{t('chat.emptyTitle')}</h1>
            <p>{t('chat.emptyText')}</p>
            <div className="empty-meta">
              {session && (
                <>
                  <span className="pill">{providerLabel(session.provider)}</span>
                  <span className="pill">{session.model}</span>
                </>
              )}
            </div>
          </div>
        ) : (
          <div className="msg-list" role="log" aria-live="polite">
            {messages.map((m, idx) => (
              <MessageBubble
                key={m.id}
                message={m}
                streaming={streaming && m.id === streamingMessageId}
                canRegenerate={idx === messages.length - 1 && canRegenerate}
                onRegenerate={handleRegenerate}
              />
            ))}
          </div>
        )}
      </div>

      <div className="composer-wrap">
        {needsKey && (
          <button type="button" className="key-banner" onClick={() => setSettingsOpen(true)}>
            <Icon name="key" size={16} />
            <span>
              <strong>{t('chat.needKeyTitle')}</strong> — {t('chat.needKeyText')}
            </span>
            <Icon name="chevron-right" size={16} />
          </button>
        )}
        <Composer
          sessionKey={session?.id ?? 'new'}
          streaming={streaming}
          onSend={handleSend}
          onStop={abortStream}
        />
      </div>
    </section>
  );
}
