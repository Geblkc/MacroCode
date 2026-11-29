import { useEffect, useState } from 'react';
import { useT } from '../../lib/i18n';
import type { TranslationKey } from '../../lib/i18n';
import { formatCost, formatTokens } from '../../lib/pricing';
import { copyText } from '../../lib/clipboard';
import { showToast } from '../../lib/toast';
import { agentActivityLabelKey, agentToolLabelKey } from '../../lib/agentActivity';
import { useActiveAgentActivity } from '../../hooks/useAgentActivity';
import { useSessionInsights } from '../../hooks/useSessionInsights';
import type { ChangedFileStatus } from '../../lib/sessionInsights';
import { Icon } from '../icons';

const STATUS_KEY: Record<ChangedFileStatus, TranslationKey> = {
  ok: 'context.fileStatus.ok',
  err: 'context.fileStatus.err',
  pending: 'context.fileStatus.pending',
  proposed: 'context.fileStatus.proposed',
};

function formatPrice(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return '—';
  return `$${Number.isInteger(value) ? value : value.toFixed(2)}`;
}

function formatClock(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function elapsedLabel(startedAt: number, now: number): string {
  const total = Math.max(0, Math.round((now - startedAt) / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return m > 0 ? `${m}:${String(s).padStart(2, '0')}` : `${s}s`;
}

/** Bağlam paneli — token/maliyet, model fiyatları, görevler ve değişen dosyalar. */
export default function ContextPanel() {
  const t = useT();
  const { hasSession, name, model, provider, insights, context, activePrice } =
    useSessionInsights();
  const activity = useActiveAgentActivity();
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!activity) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [activity]);

  if (!hasSession) {
    return (
      <div className="ctx-scroll">
        <div className="ctx-empty">
          <Icon name="bar-chart" size="sm" />
          <p>{t('context.noSession')}</p>
          <span>{t('context.noSessionHint')}</span>
        </div>
      </div>
    );
  }

  const { models, totals, files, tasks } = insights;
  const percent = context ? Math.min(100, context.percent) : 0;
  const meterClass = context?.level === 'err' ? 'err' : context?.level === 'warn' ? 'warn' : '';
  const taskPercent = tasks.total > 0 ? Math.round((tasks.done / tasks.total) * 100) : 0;

  const copyPath = (path: string) => {
    void copyText(path).then((ok) => {
      showToast(ok ? t('common.copied') : t('common.copyFailed'), ok ? 'ok' : 'err');
    });
  };

  return (
    <div className="ctx-scroll">
      {/* Genel bakış */}
      <section className="ctx-card">
        <div className="ctx-session">
          <Icon name="message" size="sm" />
          <span className="ctx-session-name" title={name}>
            {name}
          </span>
          <span className="ctx-model-badge" title={`${provider ?? ''} · ${model}`}>
            {model || t('context.unknownModel')}
          </span>
        </div>

        <div className="ctx-kpis">
          <div className="ctx-kpi">
            <span>{t('context.totalTokens')}</span>
            <strong>{formatTokens(totals.tokens.total)}</strong>
          </div>
          <div className="ctx-kpi">
            <span>{t('context.cost')}</span>
            <strong>{formatCost(totals.cost)}</strong>
            {totals.unpricedModels > 0 ? (
              <em title={t('context.noPriceHint')}>{t('context.partialCost')}</em>
            ) : null}
          </div>
          <div className="ctx-kpi">
            <span>{t('context.requests')}</span>
            <strong>{totals.messagesWithUsage}</strong>
          </div>
        </div>

        <div className="ctx-token-split">
          <span title={t('context.input')}>
            <b>↑</b> {formatTokens(totals.tokens.input)}
          </span>
          <span title={t('context.output')}>
            <b>↓</b> {formatTokens(totals.tokens.output)}
          </span>
          {totals.tokens.reasoning > 0 ? (
            <span title={t('context.reasoning')}>R {formatTokens(totals.tokens.reasoning)}</span>
          ) : null}
          {totals.tokens.cacheRead > 0 || totals.tokens.cacheWrite > 0 ? (
            <span
              title={t('context.cacheUsage', {
                read: formatTokens(totals.tokens.cacheRead),
                write: formatTokens(totals.tokens.cacheWrite),
              })}
            >
              cache {formatTokens(totals.tokens.cacheRead)}/{formatTokens(totals.tokens.cacheWrite)}
            </span>
          ) : null}
        </div>

        {context && context.window > 0 ? (
          <div className="ctx-context">
            <div className="ctx-meter-head">
              <span>{t('context.contextUsage')}</span>
              <span>
                {formatTokens(context.used)} / {formatTokens(context.window)} · %{percent}
              </span>
            </div>
            <span className="ctx-meter" aria-hidden="true">
              <span className={`ctx-fill ${meterClass}`} style={{ width: `${percent}%` }} />
            </span>
            {context.estimated ? <p className="ctx-hint">{t('context.estimated')}</p> : null}
          </div>
        ) : null}

        {activity ? (
          <div className="ctx-live">
            <span className="ctx-live-dot" aria-hidden="true" />
            <span>{t(agentActivityLabelKey(activity.phase))}</span>
            {activity.tool ? (
              <span className="ctx-live-tool" title={activity.tool.target}>
                · {t(agentToolLabelKey(activity.tool.name) ?? 'context.toolFallback')}
                {activity.tool.target ? ` ${activity.tool.target}` : ''}
              </span>
            ) : null}
            <span className="ctx-live-time">{elapsedLabel(activity.startedAt, now)}</span>
          </div>
        ) : null}
      </section>

      {/* Model bazlı kullanım */}
      <section className="ctx-card">
        <h3 className="ctx-card-title">
          <Icon name="coins" size="sm" />
          {t('context.models')}
        </h3>
        <div className="ctx-active-price">
          <span title={model}>{t('context.activePrice')}</span>
          <span className="ctx-model-name">{model || t('context.unknownModel')}</span>
          {activePrice ? (
            <span title={t('context.priceHint')}>
              {formatPrice(activePrice.input)} / {formatPrice(activePrice.output)}{' '}
              {t('context.perMillion')}
            </span>
          ) : (
            <span className="ctx-warn">{t('context.noPrice')}</span>
          )}
        </div>
        {models.length === 0 ? (
          <p className="ctx-hint">{t('context.noModels')}</p>
        ) : (
          <div className="ctx-models">
            {models.map((row) => (
              <div className="ctx-model-row" key={row.model}>
                <div className="ctx-model-line">
                  <span className="ctx-model-name" title={row.model}>
                    {row.model}
                  </span>
                  <span className="ctx-model-cost">{row.priced ? formatCost(row.cost) : '—'}</span>
                </div>
                <div className="ctx-model-line ctx-model-sub">
                  <span className="ctx-model-provider">
                    {row.provider || t('context.unknownProvider')}
                  </span>
                  <span>
                    {row.requests} {t('context.requestShort')}
                  </span>
                </div>
                <div className="ctx-model-line ctx-model-tokens">
                  <span>↑ {formatTokens(row.input)}</span>
                  <span>↓ {formatTokens(row.output)}</span>
                  {row.reasoning > 0 ? <span>R {formatTokens(row.reasoning)}</span> : null}
                  {row.cacheRead > 0 || row.cacheWrite > 0 ? (
                    <span>
                      cache {formatTokens(row.cacheRead)}/{formatTokens(row.cacheWrite)}
                    </span>
                  ) : null}
                </div>
                <div className="ctx-model-line ctx-model-price">
                  {row.price ? (
                    <span title={t('context.priceHint')}>
                      {formatPrice(row.price.input)} / {formatPrice(row.price.output)}{' '}
                      {t('context.perMillion')}
                    </span>
                  ) : (
                    <span className="ctx-warn">{t('context.noPrice')}</span>
                  )}
                </div>
              </div>
            ))}
            {totals.unpricedModels > 0 ? (
              <p className="ctx-hint">{t('context.noPriceHint')}</p>
            ) : null}
          </div>
        )}
      </section>

      {/* Görevler */}
      <section className="ctx-card">
        <h3 className="ctx-card-title">
          <Icon name="list-checks" size="sm" />
          {t('context.tasks')}
          {tasks.total > 0 ? (
            <span className="ctx-count">
              {t('context.tasksProgress', { done: tasks.done, total: tasks.total })}
            </span>
          ) : null}
        </h3>
        {tasks.total === 0 ? (
          <p className="ctx-hint">{t('context.noTasks')}</p>
        ) : (
          <>
            <span className="ctx-meter ctx-task-meter" aria-hidden="true">
              <span className="ctx-fill" style={{ width: `${taskPercent}%` }} />
            </span>
            <ul className="ctx-tasks">
              {tasks.items.map((item) => (
                <li key={item.id} className={item.done ? 'done' : ''}>
                  <span className="ctx-check" aria-hidden="true">
                    {item.done ? <Icon name="check" size="sm" /> : null}
                  </span>
                  <span className="ctx-task-text">{item.text}</span>
                  <code>{item.id}</code>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      {/* Değişen dosyalar */}
      <section className="ctx-card">
        <h3 className="ctx-card-title">
          <Icon name="file-code" size="sm" />
          {t('context.files')}
          {files.length > 0 ? <span className="ctx-count">{files.length}</span> : null}
        </h3>
        {files.length === 0 ? (
          <p className="ctx-hint">{t('context.noFiles')}</p>
        ) : (
          <ul className="ctx-files">
            {files.map((file) => {
              const toolKey = agentToolLabelKey(file.tool);
              return (
                <li key={file.path} className={`ctx-file status-${file.status}`}>
                  <Icon name={file.status === 'err' ? 'alert-triangle' : 'file-code'} size="sm" />
                  <div className="ctx-file-main">
                    <button
                      type="button"
                      className="ctx-file-path"
                      title={t('context.copyPath')}
                      onClick={() => copyPath(file.path)}
                    >
                      {file.path}
                    </button>
                    <span className="ctx-file-meta">
                      {toolKey ? t(toolKey) : file.tool}
                      {file.count > 1 ? ` · ${t('context.times', { times: file.count })}` : ''}
                    </span>
                  </div>
                  <span className={`ctx-file-status ${file.status}`}>
                    {t(STATUS_KEY[file.status])}
                  </span>
                  <time className="ctx-file-time">{formatClock(file.ts)}</time>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
