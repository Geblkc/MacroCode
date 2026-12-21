import { useEffect, useState } from 'react';
import { useT } from '../../lib/i18n';
import { agentActivityLabelKey, agentToolLabelKey } from '../../lib/agentActivity';
import { formatDuration } from '../../lib/agentManager';
import type { AgentActivity } from '../../store/agentActivity';
import { Icon, type IconName } from '../icons';

interface Props {
  activity: AgentActivity;
  /**
   * Panel görünür mü (dock sekmesi aktif mi)? `false` iken saniyelik sayaç
   * durur — gizli panelde her saniye re-render üretmenin anlamı yok.
   */
  active?: boolean;
}

function phaseIcon(phase: AgentActivity['phase']): IconName {
  if (phase === 'awaiting_approval') return 'clock';
  if (phase === 'retrying') return 'refresh';
  if (phase === 'tool') return 'terminal';
  if (phase === 'finalizing') return 'check';
  return 'cpu';
}

/** Canlı satır: aşama, hedef ve tur süresi. Süre yalnız burada yenilenir. */
export default function LiveNow({ activity, active = true }: Props) {
  const t = useT();
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = window.setInterval(() => {
      // Arka plan penceresi: saniyelik state güncellemesi gereksiz.
      if (document.hidden) return;
      setNow(Date.now());
    }, 1000);
    const onVisible = () => {
      if (!document.hidden) setNow(Date.now());
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [activity.runId, active]);

  const label = t(agentActivityLabelKey(activity.phase));
  const toolLabel = activity.tool ? agentToolLabelKey(activity.tool.name) : null;
  const toolName = activity.tool ? (toolLabel ? t(toolLabel) : activity.tool.name) : '';

  let detail: string | null = null;
  if (activity.phase === 'retrying' && activity.retry) {
    detail = t('agentActivity.retryDetail', {
      attempt: activity.retry.attempt,
      total: activity.retry.maxAttempts,
    });
  } else if (activity.tool?.target) {
    detail = activity.tool.target;
  }

  return (
    /* Canlı bölge DEĞİL: saniyelik sayaç ekran okuyucuda her saniye duyurulurdu.
       Aşama metni düz metin olarak okunabilir; süre görsel-only. */
    <div className="ctx-now" data-phase={activity.phase}>
      <span className="ctx-now-dot" aria-hidden="true" />
      <span className="ctx-now-phase">{label}</span>
      <span className="ctx-now-time" aria-hidden="true">
        {formatDuration(now - activity.startedAt)}
      </span>
      {detail ? (
        <span className="ctx-now-detail">
          <Icon name={phaseIcon(activity.phase)} size="sm" />
          {toolName ? <span className="ctx-now-tool">{toolName}</span> : null}
          <span className="ctx-now-target" title={detail}>
            {detail}
          </span>
        </span>
      ) : null}
    </div>
  );
}
