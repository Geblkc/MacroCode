import { useMemo } from 'react';
import { useT } from '../lib/i18n';
import type { TranslationKey } from '../lib/i18n';
import type { Session } from '../types';
import { useTeamActivityStore, type TeamRunPhase } from '../store/teamActivity';
import { abortTeamRun, abortTeamRunsForSession } from '../hooks/useAgent';
import { useDockStore } from '../store/dock';
import { useWriteLockForRoot } from '../hooks/useWriteLockStore';
import { writeLockLabel } from '../lib/engine/writeLock';
import { Icon } from './icons';

interface Props {
  session: Session | null;
  /** Çalışma alanı kökü — yazma kilidi bu kapsamda izlenir. */
  root?: string | null;
}

const PHASE_KEY: Record<TeamRunPhase, TranslationKey> = {
  preparing: 'team.phase.preparing',
  thinking: 'team.phase.thinking',
  writing: 'team.phase.writing',
  tool: 'team.phase.tool',
  finalizing: 'team.phase.finalizing',
};

/**
 * Kompakt takım şeridi — Terminal ile InputBar arasındaki tek satır.
 *
 * Kurulum TeamPane'e (sağ dock'un Takım sekmesi) taşındı; bu şerit yalnızca
 * **canlı izleme** için kaldı: kullanıcı sohbet yazarken hangi ajanın
 * çalıştığını, fazını ve yazma kilidini görmeye devam eder.
 *
 * - Boş ekip → tamamen gizli (yer kaplamaz; kurulum girişi Rail'deki Takım
 *   ikonunda ve InputBar aksesuar butonunda).
 * - Dolu ekip → tek satır: koordinatör + ajan noktaları + "N çalışıyor".
 * - Faz 2: aynı kökte yazma kilidi tutan/bekleyen ajanlar çip olarak görünür.
 */
export default function TeamBar({ session, root }: Props) {
  const t = useT();
  const runs = useTeamActivityStore((s) => s.runs);
  const openAt = useDockStore((s) => s.openAt);
  const profiles = session?.team?.profiles ?? [];
  // Faz 2: yazma kilidi (kök kapsamında) — boşsa göstergenin kendisi de yok.
  const writeLock = useWriteLockForRoot(root);

  const sessionId = session?.id ?? '';
  const sessionRuns = useMemo(
    () =>
      Object.values(runs)
        .filter((r) => r.sessionId === sessionId)
        .sort((a, b) => a.startedAt - b.startedAt),
    [runs, sessionId],
  );
  const liveRuns = sessionRuns.filter((r) => r.status === 'running');

  if (!session) return null;
  // Boş ekip: şerit tamamen gizlenir — kurulum pane'e taşındı, yer yemek yok.
  if (profiles.length === 0) return null;

  /** Faz 2: kilit göstergesi (boş ekipte de görünür — yazma başka yerde sürüyor olabilir). */
  const lockChip = writeLock ? (
    <span className="team-bar-lock" title={t('team.lockHint')}>
      <Icon name="circle-dot" size="sm" />
      {writeLock.owner ? t('team.lockHeld') : t('team.lockWaiting')}
      <span className="team-bar-lock-owner">{writeLockLabel(writeLock.owner)}</span>
      {writeLock.waiting.length > 0 ? (
        <span className="team-bar-lock-wait">
          + {writeLock.waiting.map(writeLockLabel).join(', ')}
        </span>
      ) : null}
    </span>
  ) : null;

  return (
    <div className="team-bar team-bar-compact" role="region" aria-label={t('team.title')}>
      <span className="team-bar-compact-dot" aria-hidden="true" />
      <span className="team-bar-title">{t('team.lead')}</span>
      <span className="team-bar-model">{session.model}</span>
      {liveRuns.length > 0 ? (
        <span className="team-bar-count">{t('team.running', { count: liveRuns.length })}</span>
      ) : null}
      {lockChip}
      <div className="team-bar-spacer" />
      {profiles.map((p) => {
        const run = [...liveRuns].reverse().find((r) => r.agentId === p.id);
        const detail = run
          ? run.tool
            ? `${t(PHASE_KEY[run.phase])} · ${run.tool.name}${run.tool.target ? ` ${run.tool.target}` : ''}`
            : t(PHASE_KEY[run.phase])
          : null;
        return (
          <span
            key={p.id}
            className={`team-agent${run ? ' running' : ''}`}
            title={`${p.provider}/${p.model} · ${p.mode}${detail ? ` · ${detail}` : ''}`}
          >
            <span className="team-agent-dot" aria-hidden="true" />
            <span className="team-agent-name">{p.name}</span>
            {run ? (
              <button
                type="button"
                className="team-agent-abort"
                aria-label={t('team.abort')}
                title={t('team.abort')}
                onClick={() => abortTeamRun(run.runId)}
              >
                <Icon name="square" size="sm" />
              </button>
            ) : null}
          </span>
        );
      })}
      {liveRuns.length > 1 ? (
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => abortTeamRunsForSession(sessionId)}
          title={t('team.abortAll')}
        >
          <Icon name="square" size="sm" />
        </button>
      ) : null}
      <button
        type="button"
        className="btn btn-ghost btn-sm"
        onClick={() => openAt('team')}
        title={t('team.manage')}
      >
        <Icon name="users" size="sm" />
      </button>
    </div>
  );
}
