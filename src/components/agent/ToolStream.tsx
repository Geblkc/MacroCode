import { memo } from 'react';
import type { ToolEvent } from '../../types';
import { useT } from '../../lib/i18n';
import { AGENT_TOOL_LABEL } from '../../lib/agentActivity';
import { compactToolTarget } from '../../lib/toolOutputDisplay';
import ToolCallCard from '../ToolCallCard';
import { Icon } from '../icons';

interface Props {
  tools: ToolEvent[];
  /**
   * Ayrıntı görünümü: kartlar açılır (hata çıktısı / canlı exec).
   * Prototipteki `.tool-row` kompakt satırlar varsayılandır; bir satıra
   * tıklamak o aracın **tam kartını** açar (çıktı kaybolmaz).
   */
  expandedIds?: ReadonlySet<string>;
  onToggle?: (id: string) => void;
}

function formatMs(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(1).replace(/\.0$/, '')}s` : `${ms}ms`;
}

/** Araç çıktısının tek satırlık özeti (gerçek çıktıdan türetilir). */
function metaOf(tool: ToolEvent, t: ReturnType<typeof useT>): string {
  if (tool.status === 'run') return '…';
  if (tool.ms !== undefined) return formatMs(tool.ms);
  if (tool.output) {
    const lines = tool.output.split('\n').filter((l) => l.trim() !== '').length;
    return lines > 0 ? t('tool.lineCount', { count: lines }) : '';
  }
  return '';
}

/**
 * Araç akışı — `design/UI.html` `.tool-stream`.
 *
 * Veri: `Terminal`'in ürettiği gerçek `ToolEvent` listesi (timeline'dan).
 * Hiçbir satır uydurulmaz; durum ikonu gerçek `status` alanından gelir.
 */
function ToolStream({ tools, expandedIds, onToggle }: Props) {
  const t = useT();
  if (tools.length === 0) return null;

  return (
    <div className="tool-stream" role="group" aria-label={t('turn.toolsTitle')}>
      {tools.map((tool) => {
        const expanded = expandedIds?.has(tool.id) ?? false;
        const labelKey = AGENT_TOOL_LABEL[tool.name];
        const label = labelKey ? t(labelKey) : tool.name;
        const target = tool.target || tool.args;
        const awaiting = tool.awaitingApproval === true;
        const running = tool.status === 'run' && !awaiting;
        const failed = tool.status === 'err';

        if (expanded) {
          return (
            <div className="tool-stream-expanded" key={tool.id}>
              <div className="tool-stream-expanded-head">
                <span className="tool-name">{label}</span>
                {target ? (
                  <span className="tool-arg" title={target}>
                    {compactToolTarget(tool.name, target)}
                  </span>
                ) : null}
                <button
                  type="button"
                  className="mini-icon"
                  onClick={() => onToggle?.(tool.id)}
                  title={t('common.close')}
                  aria-label={t('common.close')}
                >
                  <Icon name="chevron-up" size="sm" />
                </button>
              </div>
              <ToolCallCard tool={tool} />
            </div>
          );
        }

        return (
          <button
            type="button"
            key={tool.id}
            className={`tool-row${running ? ' running' : ''}${failed ? ' failed' : ''}${
              awaiting ? ' awaiting' : ''
            }`}
            onClick={() => onToggle?.(tool.id)}
            aria-expanded={false}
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
            <span className="tool-meta">{metaOf(tool, t)}</span>
          </button>
        );
      })}
    </div>
  );
}

export default memo(ToolStream);
