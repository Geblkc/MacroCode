import { memo, type ReactNode } from 'react';
import { useT } from '../../lib/i18n';
import { Icon } from '../icons';

interface Props {
  role: 'user' | 'assistant' | 'system';
  /** Tur başlığındaki saat (`HH:MM`). */
  time: string;
  /** Assistant turunda modelin görünen adı. */
  modelName?: string;
  /** Kullanıcı için avatar harfleri (yoksa generic `user` ikonu). */
  avatarText?: string;
  /** Mesaj eylemleri (yalnız assistant turunda). */
  onCopy?: () => void;
  onRetry?: () => void;
  /** Araç akışı bloğu kopyalanabilsin mi (metin gövdesi var mı). */
  canCopy?: boolean;
  /** Tur gövdesi (satırlar + araç akışı + kartlar). */
  children: ReactNode;
  /** Tur altlığı (token/maliyet) — yalnız assistant. */
  footer?: ReactNode;
  /** Arama vurgusu sınıfı (tur düzeyinde de uygulanır). */
  className?: string;
}

/**
 * Konuşma turu — `design/UI.html` `.turn`.
 *
 * Yalnızca **yerleşim** sağlar: satır içerikleri (markdown, araç kartları,
 * onay kartları) `Terminal` tarafından üretilmeye devam eder; böylece
 * `MessageLine` memo'su, streaming throttle'ı ve arama vurgusu bozulmaz.
 */
function AgentTurn({
  role,
  time,
  modelName,
  avatarText,
  onCopy,
  onRetry,
  canCopy,
  children,
  footer,
  className,
}: Props) {
  const t = useT();
  const isUser = role === 'user';
  const isSystem = role === 'system';
  const initials = (avatarText ?? '').slice(0, 2).toUpperCase();

  // Rol başlığı: kullanıcı / asistan / sistem (sistem satırları "Sen" demez).
  const title = isUser ? t('turn.you') : isSystem ? t('taskHeader.kicker') : t('turn.assistant');

  return (
    <div
      className={`turn ${isUser ? 'user-turn' : isSystem ? 'system-turn' : 'ai-turn'}${
        className ? ` ${className}` : ''
      }`}
    >
      <div
        className={`turn-avatar ${isUser ? 'user' : isSystem ? 'system' : 'ai'}`}
        aria-hidden="true"
      >
        {isUser ? (
          initials || <Icon name="user" size="sm" />
        ) : isSystem ? (
          <Icon name="info" size="sm" />
        ) : (
          <Icon name="spark" size="sm" />
        )}
      </div>

      <div className="turn-body">
        <div className="turn-head">
          <b>{title}</b>
          {!isUser && !isSystem && modelName ? (
            <span className="model-tag">{modelName}</span>
          ) : null}
          <span className="turn-time">{time}</span>

          {!isUser && !isSystem && (onCopy || onRetry) ? (
            <span className="turn-actions">
              {onCopy && canCopy ? (
                <button
                  type="button"
                  className="mini-icon"
                  title={t('turn.copy')}
                  aria-label={t('turn.copy')}
                  onClick={onCopy}
                >
                  <Icon name="copy" size="sm" />
                </button>
              ) : null}
              {onRetry ? (
                <button
                  type="button"
                  className="mini-icon"
                  title={t('turn.retry')}
                  aria-label={t('turn.retry')}
                  onClick={onRetry}
                >
                  <Icon name="refresh" size="sm" />
                </button>
              ) : null}
            </span>
          ) : null}
        </div>

        {children}

        {footer}
      </div>
    </div>
  );
}

export default memo(AgentTurn);
