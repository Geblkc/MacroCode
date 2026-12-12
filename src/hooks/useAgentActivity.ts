import { useMemo } from 'react';
import { useSessionStore } from '../store/session';
import { useAgentActivityStore, type AgentActivity } from '../store/agentActivity';
import { useTeamActivityStore } from '../store/teamActivity';
import { companionMascots, type MascotCompanion } from '../lib/agentActivity';

/** Aktif oturumun Agent aktivite durumu. */
export function useActiveAgentActivity(): AgentActivity | null {
  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  return useAgentActivityStore((s) =>
    activeSessionId ? (s.activities[activeSessionId] ?? null) : null,
  );
}

/**
 * Aktif oturumda çalışan subagent / takım worker'ı küçük maskotları.
 * Türetim saf yardımcısı `companionMascots`'tadır; burada yalnız store'lar bağlanır.
 */
export function useActiveCompanionMascots(): MascotCompanion[] {
  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  const activity = useActiveAgentActivity();
  const runs = useTeamActivityStore((s) => s.runs);

  return useMemo(
    () => companionMascots(activity, Object.values(runs), activeSessionId),
    [activity, runs, activeSessionId],
  );
}
