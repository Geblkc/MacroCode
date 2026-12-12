import { useMemo } from 'react';
import { useT } from '../lib/i18n';
import type { TranslationKey } from '../lib/i18n';
import type { Session } from '../types';
import { useTeamActivityStore, type TeamRun, type TeamRunPhase } from '../store/teamActivity';
import { abortTeamRun, abortTeamRunsForSession } from '../hooks/useAgent';
import { useWriteLockForRoot } from '../hooks/useWriteLockStore';
import { writeLockLabel } from '../lib/engine/writeLock';
import { Icon } from './icons';

interface Props {
  session: Session | null;
  /** Çalışma alanı kökü — yazma kilidi bu kapsamda izlenir. */
  root?: string | null;
  /** Ekip kurulum modalını açar. */
  onManage: () => void;
  /** Ekip tanımı yoksa barı gösterme (yalnız "ekip kur" kısayolu açık kalır). */
  compact?: boolean;
}

const PHASE_KEY: Record<TeamRunPhase, TranslationKey> = {
  preparing: 'team.phase.preparing',
  thinking: 'team.phase.thinking',
  writing: 'team.phase.writing',
  tool: 'team.phase.tool',
  finalizing: 'team.phase.finalizing',
};

const STATUS_KEY: Record<Exclude<TeamRun['status'], 'running'>, TranslationKey> = {
  done: 'team.status.done',
  error: 'team.status.error',
  aborted: 'team.status.aborted',
};

/**
 * Faz 1 — takım şeridi.
 *
 * Oturumun koordinatörünü ve farklı sağlayıcı/modellerdeki worker'larını
 * gösterir. Çalışan worker'ların aşamasını (düşünüyor / araç / yazıyor) canlı
 * yansıtır ve tek tek ya da toplu durdurma sunar.
 *
 * Faz 2: aynı kökte yazma kilidi tutan/bekleyen ajanları gösterir — kullanıcı
 * "şu anda kim yazıyor" sorusunu transkripte bakmadan görür.
 */
export default function TeamBar({ session, root, onManage, compact }: Props) {
  const t = useT();
  const runs = useTeamActivityStore((s) => s.runs);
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

  if (profiles.length === 0) {
    if (compact) return null;
    return (
      <div className="team-bar team-bar-empty">
        <Icon name="sliders" size="sm" />
        <span className="team-bar-hint">{t('team.empty')}</span>
        {lockChip}
        <button type="button" className="btn btn-ghost btn-sm" onClick={onManage}>
          <Icon name="plus" size="sm" />
          {t('team.setup')}
        </button>
      </div>
    );
  }

  return (
    <div className="team-bar" role="region" aria-label={t('team.title')}>
      <div className="team-bar-head">
        <Icon name="user" size="sm" />
        <span className="team-bar-title">{t('team.lead')}</span>
        <span className="team-bar-model">{session.model}</span>
        {liveRuns.length > 0 ? (
          <span className="team-bar-count">{t('team.running', { count: liveRuns.length })}</span>
        ) : null}
        {lockChip}
        <div className="team-bar-spacer" />
        {liveRuns.length > 1 ? (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => abortTeamRunsForSession(sessionId)}
            title={t('team.abortAll')}
          >
            <Icon name="square" size="sm" />
            {t('team.abortAll')}
          </button>
        ) : null}
        <button type="button" className="btn btn-ghost btn-sm" onClick={onManage}>
          <Icon name="settings" size="sm" />
          {t('team.manage')}
        </button>
      </div>

      <div className="team-bar-agents">
        {profiles.map((p) => {
          const run = [...liveRuns].reverse().find((r) => r.agentId === p.id);
          const detail = run
            ? run.tool
              ? `${t(PHASE_KEY[run.phase])} · ${run.tool.name}${run.tool.target ? ` ${run.tool.target}` : ''}`
              : t(PHASE_KEY[run.phase])
            : t('team.readOnly');
          return (
            <div
              key={p.id}
              className={`team-agent${run ? ' running' : ''}`}
              title={`${p.provider}/${p.model} · ${p.mode}`}
            >
              <span className="team-agent-dot" aria-hidden="true" />
              <span className="team-agent-name">{p.name}</span>
              <span className="team-agent-detail">{detail}</span>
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
              {run ? null : <span className="team-agent-model">{p.model}</span>}
            </div>
          );
        })}
        {sessionRuns
          .filter((r) => r.status !== 'running')
          .slice(-3)
          .map((r) => (
            <div key={r.runId} className={`team-agent done ${r.status}`}>
              <span className="team-agent-dot" aria-hidden="true" />
              <span className="team-agent-name">{r.agentName}</span>
              <span className="team-agent-detail">
                {t(STATUS_KEY[r.status as Exclude<TeamRun['status'], 'running'>])}
              </span>
            </div>
          ))}
      </div>
    </div>
  );
}
