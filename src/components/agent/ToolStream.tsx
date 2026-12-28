import { memo } from 'react';
import type { ToolEvent } from '../../types';
import { useT } from '../../lib/i18n';
import { compactToolTarget } from '../../lib/toolOutputDisplay';
import { Icon } from '../icons';

interface Props {
  tools: ToolEvent[];
}

function formatMs(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(1).replace(/\.0$/, '')}s` : `${ms}ms`;
}

/**
 * Araç akışı — yalnızca kompakt durum satırları.
 *
 * Araç çıktısı, stderr, kopyalama ve satır sayısı arayüzde gösterilmez;
 * kullanıcı yalnız aracın ne olduğunu, hedefini, süresini ve durumunu görür.
 * Veri katmanı (timeline/SQLite) çıktıyı taşımaya devam eder.
 */
function ToolStream({ tools }: Props) {
  const t = useT();
  if (tools.length === 0) return null;

  return (
    <div className="tool-stream" role="group" aria-label={t('turn.toolsTitle')}>
      {tools.map((tool) => {
        const label = tool.name;
        const target = tool.target || tool.args;
        const awaiting = tool.awaitingApproval === true;
        const running = tool.status === 'run' && !awaiting;
        const failed = tool.status === 'err';
        const statusLabel = awaiting
          ? t('approval.pending')
          : running
            ? t('tool.running')
            : failed
              ? t('tool.failed')
              : t('tool.done');

        return (
          <div
            key={tool.id}
            className={`tool-row${running ? ' running' : ''}${failed ? ' failed' : ''}${
              awaiting ? ' awaiting' : ''
            }`}
            title={target ? `${label} — ${target}` : label}
          >
            <span className="tool-status" aria-hidden="true">
              {running ? (
                <i className="spin" />
              ) : (
                <Icon
                  name={awaiting ? 'clock' : failed ? 'x' : 'check'}
                  size="sm"
                  className={failed ? 'is-err' : awaiting ? 'is-warn' : 'is-ok'}
                />
              )}
            </span>
            <span className="tool-name">{label}</span>
            {target ? (
              <span className="tool-arg" title={target}>
                {compactToolTarget(tool.name, target)}
              </span>
            ) : (
              <span className="tool-arg" />
            )}
            <span className="tool-meta" title={statusLabel}>
              {running ? '…' : tool.ms !== undefined ? formatMs(tool.ms) : ''}
            </span>
          </div>
        );
      })}
    </div>
  );
}

export default memo(ToolStream);
