import { useMemo } from 'react';
import { useT } from '../../lib/i18n';
import type { TranslationKey } from '../../lib/i18n';
import { useSessionInsights } from '../../hooks/useSessionInsights';
import { useSessionStore } from '../../store/session';
import { useGitStore } from '../../store/git';
import { useSettingsStore } from '../../store/settings';
import { getModel } from '../../lib/providers';
import { formatCost, formatTokens } from '../../lib/pricing';
import { deriveTodoState } from '../../lib/engine/tools/todo';
import type { AgentMode } from '../../types';
import { Icon } from '../icons';
import UsageDetails from './UsageDetails';
import TasksSection from './TasksSection';
import FilesSection from './FilesSection';

const MODE_LABEL_KEY: Record<AgentMode, TranslationKey> = {
  build: 'mode.build',
  plan: 'mode.plan',
  ask: 'mode.ask',
};

/**
 * Özet paneli — prototip `design/macrocode-desktop.html` `.stat-grid` +
 * `.kv-row` düzeni.
 *
 * Üstte dört istatistik kartı (girdi / çıktı / maliyet / bağlam), altında
 * "Çalışma" anahtar-değer satırları. **Tüm değerler gerçektir**: token ve
 * maliyet `useSessionInsights` türevlerinden, bağlam yüzdesi
 * `contextUsage`'dan, model/mod dal oturumdan, dosya ve görev sayıları
 * mesaj geçmişinden gelir. Değer yoksa `—` gösterilir; sayı uydurulmaz.
 */
export default function OverviewPanel() {
  const t = useT();
  const { hasSession, name, model, provider, insights, context, activePrice } =
    useSessionInsights();

  const session = useSessionStore((s) =>
    s.activeSessionId ? (s.sessions.find((x) => x.id === s.activeSessionId) ?? null) : null,
  );
  const customModels = useSettingsStore((s) => s.customModels);
  const gitBranch = useGitStore((s) => s.info?.branch ?? '');

  /** Görev ilerlemesi — TaskHeader ve `TasksSection` ile aynı kaynak. */
  const todo = useMemo(
    () => (session ? deriveTodoState(session.messages) : { items: [] }),
    [session],
  );
  const doneTasks = todo.items.filter((x) => x.done).length;

  if (!hasSession) {
    return (
      <div className="ctx-scroll">
        <div className="ctx-empty">
          <Icon name="bar-chart" size="lg" />
          <p>{t('context.noSession')}</p>
          <span>{t('context.noSessionHint')}</span>
        </div>
      </div>
    );
  }

  const mode = session?.agentMode ?? 'build';
  const modelName = getModel(model, customModels)?.name ?? model;
  const totals = insights.totals;
  const percent = context ? Math.min(100, context.percent) : null;
  const tokens = totals.tokens;
  const meta = [provider, model].filter(Boolean).join(' · ');

  return (
    <div className="ctx-scroll">
      <header className="ctx-head">
        <span className="ctx-head-name" title={name}>
          {name}
        </span>
        <span className="ctx-head-model" title={meta}>
          {model || t('context.unknownModel')}
        </span>
      </header>

      <section className="dp-section">
        <div className="dp-title">
          <Icon name="bar-chart" size="sm" />
          <h3>{t('overview.session')}</h3>
          <span className="dp-count">{t('overview.turns', { count: insights.turns.length })}</span>
        </div>

        <div className="stat-grid">
          <div className="stat-card">
            <div className="stat-label">{t('context.input')}</div>
            <div className="stat-value">{formatTokens(tokens.input)}</div>
            <div className="stat-sub">
              {t('overview.cacheSub', {
                read: formatTokens(tokens.cacheRead),
                write: formatTokens(tokens.cacheWrite),
              })}
            </div>
          </div>

          <div className="stat-card">
            <div className="stat-label">{t('context.output')}</div>
            <div className="stat-value">{formatTokens(tokens.output)}</div>
            <div className="stat-sub">
              {tokens.reasoning > 0
                ? t('overview.reasoningSub', { tokens: formatTokens(tokens.reasoning) })
                : t('overview.requestsSub', { count: totals.messagesWithUsage })}
            </div>
          </div>

          <div className="stat-card">
            <div className="stat-label">{t('context.cost')}</div>
            <div className="stat-value accent">{formatCost(totals.cost)}</div>
            <div className="stat-sub">
              {totals.unpricedModels > 0 ? t('context.partialCost') : t('overview.costSub')}
            </div>
          </div>

          <div className="stat-card">
            <div className="stat-label">{t('overview.context')}</div>
            <div className="stat-value">{percent !== null ? `%${percent}` : '—'}</div>
            <div className="stat-sub">
              {context && context.window > 0
                ? t('overview.contextSub', {
                    used: formatTokens(context.used),
                    window: formatTokens(context.window),
                  })
                : t('overview.contextUnknown')}
            </div>
          </div>
        </div>
      </section>

      <section className="dp-section">
        <div className="dp-title">
          <Icon name="cpu" size="sm" />
          <h3>{t('overview.run')}</h3>
        </div>

        <div className="kv-row">
          <span>{t('overview.model')}</span>
          <b title={model}>{modelName || t('context.unknownModel')}</b>
        </div>
        <div className="kv-row">
          <span>{t('overview.provider')}</span>
          <b>{provider ?? '—'}</b>
        </div>
        <div className="kv-row">
          <span>{t('overview.mode')}</span>
          <b>{t(MODE_LABEL_KEY[mode])}</b>
        </div>
        {gitBranch ? (
          <div className="kv-row">
            <span>{t('overview.branch')}</span>
            <b>{gitBranch}</b>
          </div>
        ) : null}
        <div className="kv-row">
          <span>{t('overview.files')}</span>
          <b>{insights.files.length}</b>
        </div>
        <div className="kv-row">
          <span>{t('overview.tasks')}</span>
          <b>{t('overview.taskCount', { done: doneTasks, total: todo.items.length })}</b>
        </div>
      </section>

      {/* Ayrıntılı token/maliyet kırılımı — mevcut bileşen korunur. */}
      <UsageDetails insights={insights} context={context} activePrice={activePrice} model={model} />

      {/* Görev listesi ve değişen dosyalar — Artifacts özetinin yanında
          derinlik için korunur (aynı türetme kaynakları). */}
      <TasksSection tasks={insights.tasks} />
      <FilesSection files={insights.files} />
    </div>
  );
}
