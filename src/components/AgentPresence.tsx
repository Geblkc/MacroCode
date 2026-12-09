import type { AgentActivity } from '../store/agentActivity';
import { mascotStateForPhase } from '../lib/agentActivity';
import AgentActivityBar from './AgentActivityBar';
import PixelMascot from './PixelMascot';

interface Props {
  activity: AgentActivity | null | undefined;
}

/**
 * Composer'ın üstündeki kalıcı maskot iskelesi.
 * Maskot her zaman görünür ve durum değişse de DOM'da kalır; agent
 * çalışırken sağında aktivite şeridi açılır, bitince kapanır.
 */
export default function AgentPresence({ activity }: Props) {
  return (
    <div className={`agent-presence${activity ? ' is-active' : ''}`}>
      <span className="agent-presence-mascot" aria-hidden="true">
        <PixelMascot state={activity ? mascotStateForPhase(activity.phase) : 'idle'} />
      </span>
      {activity ? <AgentActivityBar key={activity.runId} activity={activity} /> : null}
    </div>
  );
}
