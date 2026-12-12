import type { AgentActivity } from '../store/agentActivity';
import { mascotStateForPhase } from '../lib/agentActivity';
import { useActiveCompanionMascots } from '../hooks/useAgentActivity';
import AgentActivityBar from './AgentActivityBar';
import PixelMascot from './PixelMascot';

interface Props {
  activity: AgentActivity | null | undefined;
}

/**
 * Composer'ın üstündeki kalıcı maskot iskelesi.
 * Maskot her zaman görünür ve durum değişse de DOM'da kalır; agent
 * çalışırken sağında aktivite şeridi açılır, bitince kapanır.
 * Subagent / takım worker'ı çalışırken ana maskotun yanında her
 * worker için bir küçük maskot belirir (bkz. `companionMascots`).
 */
export default function AgentPresence({ activity }: Props) {
  const companions = useActiveCompanionMascots();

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
      {activity ? <AgentActivityBar key={activity.runId} activity={activity} /> : null}
    </div>
  );
}
