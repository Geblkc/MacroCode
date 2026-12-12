import { memo, type ReactNode } from 'react';
import { useT } from '../../lib/i18n';
import type { AgentMode } from '../../types';
import { Icon } from '../icons';

interface Props {
  role: 'user' | 'assistant' | 'system';
  /** Tur başlığındaki saat (`HH:MM`). */
  time: string;
  /** Assistant turunda modelin görünen adı (prototip `.agent-model`). */
  modelName?: string;
  /** Faz 1: worker turunda ajan adı. */
  agentName?: string;
  /** Assistant turunda çalışma modu (prototip `.agent-mode`). */
  mode?: AgentMode;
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
 * Konuşma turu — `design/macrocode-desktop.html` `.turn`.
 *
 * Prototip ölçüleri: solda tek karakterlik mono **prefix** (`❯` kullanıcı,
 * `◆` asistan, `·` sistem), sağında gövde. Sistem işareti bilinçli olarak
 * `///` değil sade bir nokta: ekranda `///` gürültüsü istenmiyor, ayrışma
 * renk + tipografi ile sağlanıyor. Asistan başlığı model adı + mod
 * rozeti + saat + kopyala düğmesi taşır; kullanıcı turunda başlık yoktur
 * (kart kendini anlatır, saat sağdadır).
 *
 * Yalnızca **yerleşim** sağlar: satır içerikleri (markdown, araç kartları,
 * onay kartları) `Terminal` tarafından üretilmeye devam eder; böylece
 * `MessageLine` memo'su, streaming throttle'ı ve arama vurgusu bozulmaz.
 */
function AgentTurn({
  role,
  time,
  modelName,
  agentName,
  mode,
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

  // Ekran okuyucu için tur kimliği (prefix `aria-hidden` olduğundan gerekli).
  const speaker = isUser ? t('turn.you') : isSystem ? t('taskHeader.kicker') : t('turn.assistant');
  const modeLabel = mode
    ? mode === 'build'
      ? t('mode.build')
      : mode === 'plan'
        ? t('mode.plan')
        : t('mode.ask')
    : '';

  return (
    <div
      className={`turn ${isUser ? 'user-turn' : isSystem ? 'system-turn' : 'ai-turn'}${
        className ? ` ${className}` : ''
      }`}
    >
      <span className="turn-prefix" aria-hidden="true">
        {isUser ? '❯' : isSystem ? '·' : '◆'}
      </span>

      <div className="turn-body">
        <span className="sr-only">{speaker}</span>

        {!isUser && !isSystem ? (
          <div className="turn-head">
            {agentName ? (
              <span className="agent-name" title={agentName}>
                {agentName}
              </span>
            ) : null}
            {modelName ? <span className="agent-model">{modelName}</span> : null}
            {modeLabel ? <span className="agent-mode">{modeLabel}</span> : null}
            <span className="turn-time">{time}</span>
            {onCopy || onRetry ? (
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
        ) : null}

        {children}

        {footer}
      </div>

      {/* Kullanıcı/sistem turunda saat sağda, gövdenin dışında durur. */}
      {isUser || isSystem ? <span className="turn-time turn-time-side">{time}</span> : null}
    </div>
  );
}

export default memo(AgentTurn);
