import { useEffect, useRef, useState } from 'react';
import { useT } from '@/i18n';
import { Icon } from './Icon';

interface Props {
  sessionKey: string;
  streaming: boolean;
  /** `true` dönerse taslak temizlenir (ör. anahtar eksikse metin korunur). */
  onSend: (text: string) => boolean;
  onStop: () => void;
}

/** Oturum başına taslaklar (bellekte; sohbet değişince korunur). */
const drafts = new Map<string, string>();

export function Composer({ sessionKey, streaming, onSend, onStop }: Props) {
  const t = useT();
  const [value, setValue] = useState(() => drafts.get(sessionKey) ?? '');
  const taRef = useRef<HTMLTextAreaElement>(null);

  // Oturum değişince o oturumun taslağını yükle
  useEffect(() => {
    setValue(drafts.get(sessionKey) ?? '');
  }, [sessionKey]);

  // Otomatik büyüme
  useEffect(() => {
    const ta = taRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = `${Math.min(ta.scrollHeight, 160)}px`;
  }, [value]);

  const update = (next: string) => {
    setValue(next);
    if (next) drafts.set(sessionKey, next);
    else drafts.delete(sessionKey);
  };

  const submit = () => {
    const text = value.trim();
    if (!text || streaming) return;
    if (!onSend(text)) return;
    update('');
  };

  return (
    <div className="composer">
      <div className="composer-box">
        <span className="composer-prompt" aria-hidden="true">
          ❯
        </span>
        <textarea
          ref={taRef}
          rows={1}
          value={value}
          onChange={(e) => update(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit();
            }
          }}
          placeholder={t('chat.placeholder')}
          aria-label={t('chat.placeholder')}
          enterKeyHint="send"
          autoCapitalize="sentences"
          disabled={streaming}
        />
        {streaming ? (
          <button
            type="button"
            className="composer-button composer-button--stop"
            onClick={onStop}
            aria-label={t('a11y.stop')}
          >
            <Icon name="stop" size={18} />
          </button>
        ) : (
          <button
            type="button"
            className="composer-button"
            onClick={submit}
            disabled={!value.trim()}
            aria-label={t('a11y.send')}
          >
            <Icon name="send" size={18} />
          </button>
        )}
      </div>
      <div className="composer-hint">{t('chat.composerHint')}</div>
    </div>
  );
}
