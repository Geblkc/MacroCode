import { memo, useCallback, useState } from 'react';
import type { ToolEvent } from '../../types';
import { useT } from '../../lib/i18n';
import { compactToolTarget } from '../../lib/toolOutputDisplay';
import { toolDiffPreview } from '../../lib/turns';
import { Icon } from '../icons';
import DiffCard from './DiffCard';

interface Props {
  tools: ToolEvent[];
}

function formatMs(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(1).replace(/\.0$/, '')}s` : `${ms}ms`;
}

/**
 * Araç akışı — kompakt durum satırları.
 *
 * Araç çıktısı, stderr ve kopyalama arayüzde gösterilmez; kullanıcı yalnız
 * aracın ne olduğunu, hedefini, süresini ve durumunu görür. Veri katmanı
 * (timeline/SQLite) çıktıyı taşımaya devam eder.
 *
 * Tek istisna **dosya değişikliği satırları**: `propose_patch`/`edit_file`
 * çıktısından gerçek bir patch önizlemesi ayrıştırılabiliyorsa satır
 * etkileşimli olur — sağda gerçek `+N −M` sayısı ve `>` (aç/kapa) görünür,
 * tıklayınca satırın hemen altında satır içi diff paneli açılır. Sayılar ve
 * satırlar araç çıktısından gelir (`lib/turns.toolDiffPreview`); uydurma yok.
 */
function ToolStream({ tools }: Props) {
  const t = useT();
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());

  const toggle = useCallback((id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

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

        // Gerçek patch önizlemesi (yalnız propose_patch/edit_file çıktısında).
        const preview = toolDiffPreview(tool);
        const open = preview !== null && expanded.has(tool.id);
        const panelId = `tool-diff-${tool.id}`;
        const stateClass = `${running ? ' running' : ''}${failed ? ' failed' : ''}${
          awaiting ? ' awaiting' : ''
        }`;

        const rowInner = (
          <>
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
            {preview ? (
              <span
                className="tool-stat"
                title={t('tool.diffStat', { add: preview.add, del: preview.del })}
              >
                <i className="add">+{preview.add}</i>
                <i className="del">−{preview.del}</i>
              </span>
            ) : null}
            <span className="tool-meta" title={statusLabel}>
              {running ? '…' : tool.ms !== undefined ? formatMs(tool.ms) : ''}
            </span>
          </>
        );

        return (
          <div className="tool-row-wrap" key={tool.id}>
            {preview ? (
              <button
                type="button"
                className={`tool-row is-editable${open ? ' is-open' : ''}${stateClass}`}
                title={target ? `${label} — ${target}` : label}
                aria-expanded={open}
                aria-controls={panelId}
                aria-label={`${label} — ${t('tool.diffToggle')}`}
                onClick={() => toggle(tool.id)}
              >
                {rowInner}
                <Icon name="chevron-right" size="sm" className="tool-row-chev" />
              </button>
            ) : (
              <div
                className={`tool-row${stateClass}`}
                title={target ? `${label} — ${target}` : label}
              >
                {rowInner}
              </div>
            )}
            {open && preview ? (
              <div
                className="tool-expand"
                id={panelId}
                role="region"
                aria-label={t('tool.diffPanel')}
              >
                <DiffCard preview={preview} bare />
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

export default memo(ToolStream);
