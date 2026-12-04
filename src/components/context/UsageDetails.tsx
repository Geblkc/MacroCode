import { useEffect, useRef } from 'react';
import { useT } from '../../lib/i18n';
import { formatCost, formatTokens } from '../../lib/pricing';
import type { ContextUsage } from '../../lib/engine/contextUsage';
import type { ModelPrice } from '../../types';
import type { SessionInsights } from '../../lib/sessionInsights';
import { Icon } from '../icons';

interface Props {
  insights: SessionInsights;
  context: ContextUsage | null;
  activePrice?: ModelPrice;
  model: string;
  /** Genel bakış sekmesinde bölüm açık başlar. */
  defaultOpen?: boolean;
}

function formatPrice(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value)) return '—';
  return `$${Number.isInteger(value) ? value : value.toFixed(2)}`;
}

/** Token/maliyet kırılımı — varsayılan kapalı, canlı akışın altında. */
export default function UsageDetails({
  insights,
  context,
  activePrice,
  model,
  defaultOpen,
}: Props) {
  const t = useT();
  const ref = useRef<HTMLDetailsElement | null>(null);

  useEffect(() => {
    if (defaultOpen && ref.current) ref.current.open = true;
  }, [defaultOpen]);

  const { models, totals } = insights;
  const percent = context ? Math.min(100, context.percent) : 0;
  const meterClass = context?.level === 'err' ? 'err' : context?.level === 'warn' ? 'warn' : '';

  return (
    <details className="ctx-section ctx-usage" ref={ref}>
      <summary className="ctx-section-head">
        <Icon name="coins" size="sm" />
        <span>{t('context.usage.title')}</span>
        <span className="ctx-section-meta">
          {t('context.usage.summary', {
            tokens: formatTokens(totals.tokens.total),
            cost: formatCost(totals.cost),
          })}
        </span>
        <Icon name="chevron-down" size="sm" className="ctx-chevron" />
      </summary>

      <div className="ctx-section-body">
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
              <div className="ctx-model" key={row.model}>
                <div className="ctx-model-line">
                  <span className="ctx-model-name" title={row.model}>
                    {row.model}
                  </span>
                  <span className="ctx-model-cost">
                    {row.priced ? formatCost(row.cost) : t('context.noPrice')}
                  </span>
                </div>
                <div className="ctx-model-line ctx-model-sub">
                  <span>{row.provider || t('context.unknownProvider')}</span>
                  <span>
                    {row.requests} {t('context.requestShort')}
                  </span>
                </div>
                <div className="ctx-model-line ctx-model-sub ctx-model-tokens">
                  <span>↑ {formatTokens(row.input)}</span>
                  <span>↓ {formatTokens(row.output)}</span>
                  {row.reasoning > 0 ? <span>R {formatTokens(row.reasoning)}</span> : null}
                  {row.cacheRead > 0 || row.cacheWrite > 0 ? (
                    <span>
                      cache {formatTokens(row.cacheRead)}/{formatTokens(row.cacheWrite)}
                    </span>
                  ) : null}
                </div>
                <div className="ctx-model-line ctx-model-sub">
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
      </div>
    </details>
  );
}
