import { useEffect, useMemo, useRef } from 'react';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { useLocale, useT } from '../lib/i18n';
import { formatCost, formatTokens } from '../lib/pricing';
import { computeMetrics, filterUsageEvents, formatDayLabel } from '../lib/stats';
import type { UsageAgentRow, UsageDayRow, UsageModelRow } from '../lib/stats';
import { STATS_RANGES, useStatsStore } from '../store/stats';
import type { StatsRange } from '../store/stats';
import { Icon } from './icons';
import Segmented from './Segmented';

interface Props {
  open: boolean;
  onClose: () => void;
}

const RANGE_KEYS = {
  7: 'stats.range.7d',
  30: 'stats.range.30d',
  90: 'stats.range.90d',
} as const;

/** Aralık etiketleri — Segmented için tek kaynak. */
const RANGE_ITEMS = STATS_RANGES.map((days) => ({
  id: String(days),
  labelKey: RANGE_KEYS[days],
}));

export default function StatsScreen({ open, onClose }: Props) {
  const t = useT();
  const locale = useLocale();
  const range = useStatsStore((s) => s.range);
  const setRange = useStatsStore((s) => s.setRange);
  const provider = useStatsStore((s) => s.provider);
  const setProvider = useStatsStore((s) => s.setProvider);
  const model = useStatsStore((s) => s.model);
  const setModel = useStatsStore((s) => s.setModel);
  const events = useStatsStore((s) => s.events);
  const options = useStatsStore((s) => s.options);
  const loading = useStatsStore((s) => s.loading);
  const loaded = useStatsStore((s) => s.loaded);
  const error = useStatsStore((s) => s.error);
  const loadStats = useStatsStore((s) => s.loadStats);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const trapFocus = useFocusTrap(dialogRef, open);

  useEffect(() => {
    if (open) void loadStats();
  }, [open, loadStats]);

  // Escape ile kapatma (diğer modallarla aynı davranış).
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, onClose]);

  const metrics = useMemo(
    () => computeMetrics(filterUsageEvents(events, { days: range, provider, model })),
    [events, range, provider, model],
  );

  // Tablo en yeniden eskiye; özet satırı toplamları değiştirmez.
  const dayRows = useMemo(() => [...metrics.byDay].reverse(), [metrics.byDay]);

  if (!open) return null;

  const hasData = metrics.totalRequests > 0;
  const modelChoices = provider
    ? options.models.filter((id) => events.some((e) => e.model === id && e.provider === provider))
    : options.models;

  return (
    <div className="stats-overlay" onClick={onClose}>
      <div
        className="stats-modal"
        role="dialog"
        aria-modal="true"
        aria-label={t('stats.screen.title')}
        ref={dialogRef}
        onKeyDown={trapFocus}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="stats-header">
          <h2>
            <Icon name="bar-chart" size="sm" className="head-icon" /> {t('stats.screen.title')}
          </h2>
          <button className="modal-close" onClick={onClose} aria-label={t('common.close')}>
            <Icon name="x" size="sm" />
          </button>
        </div>

        <div className="stats-toolbar">
          <Segmented
            items={RANGE_ITEMS.map((r) => ({ id: r.id, label: t(r.labelKey) }))}
            value={String(range)}
            onChange={(id) => setRange(Number(id) as StatsRange)}
            ariaLabel={t('stats.range.label')}
          />
          <span className="spacer" />
          <select
            className="stats-select"
            value={provider}
            aria-label={t('stats.filter.provider')}
            onChange={(e) => setProvider(e.target.value)}
          >
            <option value="">{t('stats.filter.all')}</option>
            {options.providers.map((id) => (
              <option key={id} value={id}>
                {id}
              </option>
            ))}
          </select>
          <select
            className="stats-select"
            value={model}
            aria-label={t('stats.filter.model')}
            onChange={(e) => setModel(e.target.value)}
          >
            <option value="">{t('stats.filter.all')}</option>
            {modelChoices.map((id) => (
              <option key={id} value={id}>
                {id}
              </option>
            ))}
          </select>
        </div>

        <div className="stats-summary">
          <span className="stats-summary-item">
            <span className="stats-summary-value">{metrics.totalRequests}</span>
            {t('stats.summary.requests')}
          </span>
          <span className="stats-summary-item">
            <span className="stats-summary-value">{formatTokens(metrics.totalTokens)}</span>
            {t('stats.summary.tokens')}
          </span>
          <span className="stats-summary-item">
            <span className="stats-summary-value">{formatCost(metrics.totalCost)}</span>
            {t('stats.table.cost')}
          </span>
          <span className="stats-summary-item">
            <span className="stats-summary-value">{metrics.totalSessions}</span>
            {t('stats.summary.sessions')}
          </span>
        </div>

        <div className="stats-content">
          {error ? <p className="stats-error">{t('stats.error')}</p> : null}
          {loading && !loaded ? <p className="stats-note">{t('stats.loading')}</p> : null}
          {!loading && !hasData && !error ? <p className="stats-note">{t('stats.empty')}</p> : null}

          {hasData ? (
            <>
              <section className="stats-section">
                <h3>{t('stats.section.days')}</h3>
                <div className="stats-table-wrap">
                  <table className="table stats-table">
                    <thead>
                      <tr>
                        <th scope="col">{t('stats.table.day')}</th>
                        <th scope="col" className="num">
                          {t('stats.table.requests')}
                        </th>
                        <th scope="col" className="num">
                          {t('stats.table.tokens')}
                        </th>
                        <th scope="col" className="num">
                          {t('stats.table.cost')}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {dayRows.map((row) => (
                        <DayRow key={row.day} row={row} locale={locale} />
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              <section className="stats-section">
                <h3>{t('stats.section.models')}</h3>
                <div className="stats-table-wrap">
                  <table className="table stats-table">
                    <thead>
                      <tr>
                        <th scope="col">{t('stats.table.model')}</th>
                        <th scope="col" className="num">
                          {t('stats.table.requests')}
                        </th>
                        <th scope="col" className="num">
                          {t('stats.table.tokens')}
                        </th>
                        <th scope="col" className="num">
                          {t('stats.table.cost')}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {metrics.byModel.map((row) => (
                        <ModelRow key={row.model} row={row} />
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* C4 — ajan bazlı kırılım: koordinatör + worker'lar ayrı satırda. */}
              {metrics.byAgent.length > 1 ? (
                <section className="stats-section">
                  <h3>{t('stats.section.agents')}</h3>
                  <div className="stats-table-wrap">
                    <table className="table stats-table">
                      <thead>
                        <tr>
                          <th scope="col">{t('stats.table.agent')}</th>
                          <th scope="col" className="num">
                            {t('stats.table.requests')}
                          </th>
                          <th scope="col" className="num">
                            {t('stats.table.tokens')}
                          </th>
                          <th scope="col" className="num">
                            {t('stats.table.cost')}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {metrics.byAgent.map((row) => (
                          <AgentRow key={row.agentId} row={row} />
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              ) : null}
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function DayRow({ row, locale }: { row: UsageDayRow; locale: string }) {
  return (
    <tr>
      <td className="col-day">
        <span className="cell-main">{formatDayLabel(row.timestamp, locale)}</span>
      </td>
      <td className="num">{row.requests}</td>
      <td className="num">{formatTokens(row.tokens)}</td>
      <td className="num">{formatCost(row.cost)}</td>
    </tr>
  );
}

function ModelRow({ row }: { row: UsageModelRow }) {
  return (
    <tr>
      <td>
        <span className="cell-main">{row.model}</span>
        {row.provider ? <span className="cell-sub">{row.provider}</span> : null}
      </td>
      <td className="num">{row.requests}</td>
      <td className="num">{formatTokens(row.tokens)}</td>
      <td className="num">{formatCost(row.cost)}</td>
    </tr>
  );
}

/** C4 — ajan satırı: `lead` koordinatördür, diğerleri worker profil kimliği. */
function AgentRow({ row }: { row: UsageAgentRow }) {
  const t = useT();
  return (
    <tr>
      <td>
        <span className="cell-main">
          {row.agentId === 'lead' ? t('stats.agent.lead') : row.agentId}
        </span>
        {row.models.length > 0 ? <span className="cell-sub">{row.models.join(', ')}</span> : null}
      </td>
      <td className="num">{row.requests}</td>
      <td className="num">{formatTokens(row.tokens)}</td>
      <td className="num">{formatCost(row.cost)}</td>
    </tr>
  );
}
