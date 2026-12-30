import { useState } from 'react';
import type { Message } from '@/types';
import { useT } from '@/i18n';
import { formatChatError } from '@/lib/errors';
import { providerLabel } from '@/lib/providers';
import { Markdown } from './Markdown';
import { Icon } from './Icon';
import { copyText } from '@/lib/clipboard';

interface Props {
  message: Message;
  streaming: boolean;
  canRegenerate: boolean;
  onRegenerate: () => void;
}

function formatTime(ts: number): string {
  try {
    return new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(ts);
  } catch {
    return '';
  }
}

export function MessageBubble({ message, streaming, canRegenerate, onRegenerate }: Props) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const [reasoningOpen, setReasoningOpen] = useState(false);
  const isUser = message.role === 'user';

  const handleCopy = async () => {
    const ok = await copyText(message.content);
    if (!ok) return;
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  if (isUser) {
    return (
      <article className="msg msg--user">
        <div className="msg-bubble">
          <p>{message.content}</p>
        </div>
        <div className="msg-meta msg-meta--user">
          <span>{formatTime(message.timestamp)}</span>
          <button
            type="button"
            className="msg-action"
            onClick={handleCopy}
            aria-label={t('chat.copyMessage')}
          >
            <Icon name={copied ? 'check' : 'copy'} size={14} />
          </button>
        </div>
      </article>
    );
  }

  const hasContent = message.content.trim().length > 0;
  const showThinking = streaming && !hasContent && !message.reasoning;

  return (
    <article className="msg msg--assistant">
      <header className="msg-header">
        <span className="msg-avatar" aria-hidden="true">
          m&lt;
        </span>
        <span className="msg-author">
          {message.provider ? providerLabel(message.provider) : t('chat.assistant')}
        </span>
        {message.model && <span className="msg-model">{message.model}</span>}
        <span className="msg-time">{formatTime(message.timestamp)}</span>
      </header>

      {message.reasoning && (
        <div className="msg-reasoning">
          <button
            type="button"
            className="msg-reasoning-toggle"
            onClick={() => setReasoningOpen((v) => !v)}
            aria-expanded={reasoningOpen}
          >
            <Icon name="chevron-right" size={14} className={reasoningOpen ? 'rot90' : ''} />
            {streaming && !hasContent ? t('chat.thinking') : 'Reasoning'}
          </button>
          {(reasoningOpen || (streaming && !hasContent)) && (
            <div className="msg-reasoning-body">{message.reasoning}</div>
          )}
        </div>
      )}

      {showThinking && (
        <div className="msg-thinking" role="status">
          <span className="dot" />
          <span className="dot" />
          <span className="dot" />
        </div>
      )}

      {hasContent && (
        <div className={`msg-content${streaming ? ' is-streaming' : ''}`}>
          <Markdown source={message.content} />
        </div>
      )}

      {message.aborted && !message.error && <div className="msg-note">{t('errors.aborted')}</div>}

      {message.error && (
        <div className="msg-error" role="alert">
          <Icon name="alert" size={16} />
          <span>{formatChatError(message.error, t)}</span>
        </div>
      )}

      {!streaming && (hasContent || message.error) && (
        <footer className="msg-footer">
          {hasContent && (
            <button type="button" className="msg-action" onClick={handleCopy}>
              <Icon name={copied ? 'check' : 'copy'} size={14} />
              {copied ? t('common.copied') : t('common.copy')}
            </button>
          )}
          {canRegenerate && (
            <button type="button" className="msg-action" onClick={onRegenerate}>
              <Icon name="refresh" size={14} />
              {t('chat.regenerate')}
            </button>
          )}
        </footer>
      )}
    </article>
  );
}
