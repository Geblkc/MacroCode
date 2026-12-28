import { useT } from '../lib/i18n';
import {
  agentActivityLabelKey,
  agentToolLabelKey,
  mascotStateForPhase,
} from '../lib/agentActivity';
import type { AgentActivity } from '../store/agentActivity';
import { useActiveCompanionMascots } from '../hooks/useAgentActivity';
import PixelMascot from './PixelMascot';

interface Props {
  activity: AgentActivity | null | undefined;
}

/**
 * Composer'ın üstündeki kalıcı maskot iskelesi.
 * Maskot her zaman görünür ve durum değişse de DOM'da kalır; agent'ın ne
 * yaptığı composer satırında (önek halkası + placeholder) ve sağ dock'un
 * canlı satırında yazılır — burada ayrı bir aktivite şeridi YOKTUR.
 * Subagent / takım worker'ı çalışırken ana maskotun yanında her
 * worker için bir küçük maskot belirir (bkz. `companionMascots`).
 *
 * Aşama metninin ekran okuyucu duyurusu burada, görsel olarak gizli
 * canlı bölgede tutulur: düğüm her zaman mount kalır, yalnız metni
 * değişir (Faz 7 kuralı — token başına değil, aşama değişiminde duyurulur).
 */
export default function AgentPresence({ activity }: Props) {
  const t = useT();
  const companions = useActiveCompanionMascots();

  let announcement = '';
  if (activity) {
    const label = t(agentActivityLabelKey(activity.phase));
    let detail: string | null = null;
    if (activity.phase === 'retrying' && activity.retry) {
      detail = t('agentActivity.retryDetail', {
        attempt: activity.retry.attempt,
        total: activity.retry.maxAttempts,
      });
    } else if (activity.tool) {
      const toolKey = agentToolLabelKey(activity.tool.name);
      const toolLabel = toolKey ? t(toolKey) : activity.tool.name;
      detail = activity.tool.target ? `${toolLabel} · ${activity.tool.target}` : toolLabel;
    }
    announcement = `${t('agentActivity.ariaLabel')}: ${label}${detail ? ` — ${detail}` : ''}`;
  }

  return (
    <div className={`agent-presence${activity ? ' is-active' : ''}`}>
      <span className="agent-presence-mascot" aria-hidden="true">
        <PixelMascot state={activity ? mascotStateForPhase(activity.phase) : 'idle'} />
      </span>
      {companions.length > 0 ? (
        <span className="agent-presence-minis" aria-hidden="true">
          {companions.map((c, i) => (
            <span key={c.key} className="agent-presence-mini">
              <PixelMascot state={c.state} offset={i * 160} />
            </span>
          ))}
        </span>
      ) : null}
      <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {announcement}
      </span>
    </div>
  );
}
