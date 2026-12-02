import { memo, useMemo } from 'react';
import { useT } from '../../lib/i18n';
import { useSettingsStore } from '../../store/settings';
import { useGitStore } from '../../store/git';
import { useSessionInsights } from '../../hooks/useSessionInsights';
import { deriveTodoState } from '../../lib/engine/tools/todo';
import { getModel } from '../../lib/providers';
import type { Session } from '../../types';
import { Icon } from '../icons';

interface Props {
  session: Session;
  /** Bekleyen onay sayısı (gerçek kuyruk). */
  pendingCount: number;
  clockFormat: '24h' | '12h';
}

function formatClock(ts: number, fmt: '24h' | '12h'): string {
  const d = new Date(ts);
  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  if (fmt === '12h') {
    const h = d.getHours() % 12 || 12;
    return `${h}:${pad(d.getMinutes())} ${d.getHours() < 12 ? 'AM' : 'PM'}`;
  }
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * Sohbet üstü görev başlığı — `design/UI.html` `.task-head`.
 *
 * Tüm değerler gerçektir (mock metin yok):
 * - başlık: oturumun **ilk kullanıcı mesajı** (yoksa oturum adı)
 * - başlangıç saati: `session.createdAt`
 * - mod: `session.agentMode` · model: oturum modelinin görünen adı
 * - dal: `useGitStore.info.branch` (repo yoksa çip gizlenir)
 * - dosya sayısı: `useSessionInsights().insights.files` (yazma araçlarından)
 * - görev ilerlemesi: `deriveTodoState` (TaskPanel ile tek kaynak)
 * - onay: gerçek bekleyen onay sayısı
 */
function TaskHeader({ session, pendingCount, clockFormat }: Props) {
  const t = useT();
  const customModels = useSettingsStore((s) => s.customModels);
  const gitBranch = useGitStore((s) => s.info?.branch ?? '');
  const { insights } = useSessionInsights();
  const tasks = useMemo(() => deriveTodoState(session.messages).items, [session.messages]);

  const firstUser = useMemo(
    () => session.messages.find((m) => m.role === 'user' && m.content.trim().length > 0),
    [session.messages],
  );

  const title = firstUser
    ? (firstUser.content.trim().split('\n')[0] ?? '')
    : session.name || t('taskHeader.kicker');

  const mode = session.agentMode ?? 'build';
  const modeLabel =
    mode === 'build' ? t('mode.build') : mode === 'plan' ? t('mode.plan') : t('mode.ask');
  const modeDesc =
    mode === 'build'
      ? t('mode.buildDesc')
      : mode === 'plan'
        ? t('mode.planDesc')
        : t('mode.askDesc');
  const modelName = getModel(session.model, customModels)?.name ?? session.model;

  const toolCalls = useMemo(
    () =>
      session.messages.reduce(
        (n, m) => n + (m.role === 'assistant' ? (m.toolCalls?.length ?? 0) : 0),
        0,
      ),
    [session.messages],
  );

  const doneTasks = tasks.filter((x) => x.done).length;

  return (
    <header className="task-head">
      <div className="task-kicker">
        <span className="kicker-label">{t('taskHeader.kicker')}</span>
        <span className="kicker-dot" aria-hidden="true" />
        <span>
          {t('taskHeader.startedAt', { time: formatClock(session.createdAt, clockFormat) })}
        </span>
        <span className="kicker-dot" aria-hidden="true" />
        <span className={`agent-mode-badge ${mode}`} title={modeDesc}>
          <Icon
            name={mode === 'build' ? 'wrench' : mode === 'plan' ? 'list-checks' : 'message'}
            size="sm"
          />
          {modeLabel}
        </span>
        {modelName ? (
          <>
            <span className="kicker-dot" aria-hidden="true" />
            <span className="kicker-model" title={session.model}>
              {modelName}
            </span>
          </>
        ) : null}
      </div>

      <h1 title={title}>{title}</h1>

      <div className="task-chips">
        {gitBranch ? (
          <span className="chip" title={gitBranch}>
            <Icon name="branch" size="sm" />
            {t('taskHeader.chipBranch', { branch: gitBranch })}
          </span>
        ) : null}
        {insights.files.length > 0 ? (
          <span className="chip">
            <Icon name="file-code" size="sm" />
            {t('taskHeader.chipFiles', { count: insights.files.length })}
          </span>
        ) : null}
        {toolCalls > 0 ? (
          <span className="chip">
            <Icon name="wrench" size="sm" />
            {t('taskHeader.chipTools', { count: toolCalls })}
          </span>
        ) : null}
        {tasks.length > 0 ? (
          <span className="chip">
            <Icon name="list-checks" size="sm" />
            {t('task.progress', { done: doneTasks, total: tasks.length })}
          </span>
        ) : null}
        {pendingCount > 0 ? (
          <span className="chip accent">
            <Icon name="clock" size="sm" />
            {t('taskHeader.chipPending', { count: pendingCount })}
          </span>
        ) : null}
      </div>
    </header>
  );
}

export default memo(TaskHeader);
