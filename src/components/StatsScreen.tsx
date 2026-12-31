import { useEffect, useMemo, useRef, useState } from 'react';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { useLocale, useT } from '../lib/i18n';
import { formatCost, formatTokens } from '../lib/pricing';
import {
  computeMetrics,
  estimatedSummary,
  fillDailySeries,
  filterUsageEvents,
  formatDayLabel,
  periodDelta,
  previousPeriodEvents,
  reliabilityByModel,
  sortUsageRows,
  tokenComposition,
} from '../lib/stats';
import type {
  PeriodDelta,
  UsageAgentRow,
  UsageDayRow,
  UsageModelRow,
  UsageProviderRow,
  UsageSortKey,
} from '../lib/stats';
import {
  usageEventsToCsv,
  usageEventsToJson,
  usageExportFilename,
  type UsageExportFormat,
} from '../lib/statsExport';
import { STATS_RANGES, useStatsStore } from '../store/stats';
import type { StatsRange } from '../store/stats';
import RowMenu from './RowMenu';
import { Icon } from './icons';
import Segmented from './Segmented';
import { SectionHead, SectionSearch, ShareCell, SortableTh } from './stats/controls';
import { toggleSort, type SortState } from './stats/sort';
import ReliabilityTable from './stats/ReliabilityTable';
import TokenComposition from './stats/TokenComposition';
import TrendStrip, { type TrendMetric } from './stats/TrendStrip';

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

type DaySortKey = 'day' | UsageSortKey;

interface BucketTotals {
  requests: number;
  tokens: number;
  cost: number;
}

const ratio = (value: number, total: number) => (total > 0 ? value / total : 0);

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

  const [trendMetric, setTrendMetric] = useState<TrendMetric>('cost');
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [daySort, setDaySort] = useState<SortState<DaySortKey>>({ key: 'day', dir: 'desc' });
  const [modelSort, setModelSort] = useState<SortState<UsageSortKey>>({
    key: 'requests',
    dir: 'desc',
  });
  const [providerSort, setProviderSort] = useState<SortState<UsageSortKey>>({
    key: 'requests',
    dir: 'desc',
  });
  const [agentSort, setAgentSort] = useState<SortState<UsageSortKey>>({
    key: 'requests',
    dir: 'desc',
  });
  const [modelQuery, setModelQuery] = useState('');
  const [agentQuery, setAgentQuery] = useState('');
  const [exportAnchor, setExportAnchor] = useState<DOMRect | null>(null);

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

  // Aralık/filtre değişince seçili gün artık görünür olmayabilir.
  useEffect(() => {
    setSelectedDay(null);
  }, [range, provider, model]);

  const filter = useMemo(() => ({ days: range, provider, model }), [range, provider, model]);
  const filtered = useMemo(() => filterUsageEvents(events, filter), [events, filter]);
  const metrics = useMemo(() => computeMetrics(filtered), [filtered]);
  const previous = useMemo(
    () => computeMetrics(previousPeriodEvents(events, filter)),
    [events, filter],
  );
  const composition = useMemo(() => tokenComposition(filtered), [filtered]);
  const reliabilityRows = useMemo(() => reliabilityByModel(filtered), [filtered]);
  const estimated = useMemo(() => estimatedSummary(filtered), [filtered]);
  const trendSeries = useMemo(() => fillDailySeries(metrics.byDay, range), [metrics.byDay, range]);

  const deltas = {
    requests: periodDelta(metrics.totalRequests, previous.totalRequests),
    tokens: periodDelta(metrics.totalTokens, previous.totalTokens),
    cost: periodDelta(metrics.totalCost, previous.totalCost),
    sessions: periodDelta(metrics.totalSessions, previous.totalSessions),
  };

  const dayRows = useMemo(() => {
    const rows = [...metrics.byDay];
    const sign = daySort.dir === 'asc' ? 1 : -1;
    const key = daySort.key;
    if (key === 'day') rows.sort((a, b) => a.day.localeCompare(b.day) * sign);
    else rows.sort((a, b) => (a[key] - b[key]) * sign);
    return rows;
  }, [metrics.byDay, daySort]);

  const modelRows = useMemo(() => {
    const rows = sortUsageRows(metrics.byModel, modelSort.key, modelSort.dir);
    const q = modelQuery.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) => `${r.model} ${r.provider}`.toLowerCase().includes(q));
  }, [metrics.byModel, modelSort, modelQuery]);

  const providerRows = useMemo(
    () => sortUsageRows(metrics.byProvider, providerSort.key, providerSort.dir),
    [metrics.byProvider, providerSort],
  );

  const agentRows = useMemo(() => {
    const rows = sortUsageRows(metrics.byAgent, agentSort.key, agentSort.dir);
    const q = agentQuery.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) => {
      const label = r.agentId === 'lead' ? t('stats.agent.lead') : r.agentId;
      return `${label} ${r.models.join(' ')}`.toLowerCase().includes(q);
    });
  }, [metrics.byAgent, agentSort, agentQuery, t]);

  if (!open) return null;

  const hasData = metrics.totalRequests > 0;
  const modelChoices = provider
    ? options.models.filter((id) => events.some((e) => e.model === id && e.provider === provider))
    : options.models;
  const totals: BucketTotals = {
    requests: metrics.totalRequests,
    tokens: metrics.totalTokens,
    cost: metrics.totalCost,
  };
  const showModelSearch = metrics.byModel.length > 8;
  const showAgentSearch = metrics.byAgent.length > 8;

  const selectDay = (day: string | null) => {
    setSelectedDay(day);
    if (!day) return;
    requestAnimationFrame(() => {
      document
        .getElementById(`stats-day-${day}`)
        ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
  };

  const handleExport = (format: UsageExportFormat) => {
    const text =
      format === 'csv' ? `\uFEFF${usageEventsToCsv(filtered)}` : usageEventsToJson(filtered);
    downloadText(
      text,
      usageExportFilename(format),
      format === 'csv' ? 'text/csv;charset=utf-8' : 'application/json',
    );
  };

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
          <button
            type="button"
            className="stats-export-btn"
            title={t('stats.export.label')}
            aria-label={t('stats.export.label')}
            aria-haspopup="menu"
            aria-expanded={exportAnchor !== null}
            onClick={(e) =>
              setExportAnchor(exportAnchor ? null : e.currentTarget.getBoundingClientRect())
            }
          >
            <Icon name="download" size="sm" />
          </button>
        </div>

        <div className="stats-summary">
          <span className="stats-summary-item">
            <span className="stats-summary-value">{metrics.totalRequests}</span>
            {t('stats.summary.requests')}
            <SummaryDelta delta={deltas.requests} previous={String(previous.totalRequests)} />
          </span>
          <span className="stats-summary-item">
            <span className="stats-summary-value">{formatTokens(metrics.totalTokens)}</span>
            {t('stats.summary.tokens')}
            <SummaryDelta delta={deltas.tokens} previous={formatTokens(previous.totalTokens)} />
          </span>
          <span className="stats-summary-item">
            <span className="stats-summary-value">{formatCost(metrics.totalCost)}</span>
            {t('stats.table.cost')}
            <SummaryDelta delta={deltas.cost} previous={formatCost(previous.totalCost)} />
          </span>
          <span className="stats-summary-item">
            <span className="stats-summary-value">{metrics.totalSessions}</span>
            {t('stats.summary.sessions')}
            <SummaryDelta delta={deltas.sessions} previous={String(previous.totalSessions)} />
          </span>
        </div>

        {hasData ? (
          <div className="stats-subsummary">
            <span className="stats-subsummary-item">
              <span className="stats-subsummary-label">{t('stats.sub.cache')}</span>
              <span className="stats-subsummary-value">{formatTokens(metrics.cacheSavings)}</span>
            </span>
            <span className="stats-subsummary-item">
              <span className="stats-subsummary-label">{t('stats.sub.avgPerSession')}</span>
              <span className="stats-subsummary-value">
                {formatCost(metrics.avgCostPerSession)}
              </span>
            </span>
            {estimated.count > 0 ? (
              <span className="stats-subsummary-item" title={t('stats.sub.estimatedHint')}>
                {t('stats.sub.estimated', { n: estimated.count })}
              </span>
            ) : null}
          </div>
        ) : null}

        <div className="stats-content">
          {error ? <p className="stats-error">{t('stats.error')}</p> : null}
          {loading && !loaded ? <p className="stats-note">{t('stats.loading')}</p> : null}
          {!loading && !hasData && !error ? <p className="stats-note">{t('stats.empty')}</p> : null}

          {hasData ? (
            <>
              <TrendStrip
                series={trendSeries}
                metric={trendMetric}
                onMetricChange={setTrendMetric}
                selectedDay={selectedDay}
                onSelectDay={selectDay}
              />

              <TokenComposition composition={composition} />

              <section className="stats-section">
                <SectionHead title={t('stats.section.days')} />
                <div className="stats-table-wrap">
                  <table className="table stats-table">
                    <thead>
                      <tr>
                        <SortableTh
                          label={t('stats.table.day')}
                          sortKey="day"
                          sort={daySort}
                          onSort={(key) => setDaySort((s) => toggleSort(s, key))}
                        />
                        <SortableTh
                          label={t('stats.table.requests')}
                          sortKey="requests"
                          sort={daySort}
                          onSort={(key) => setDaySort((s) => toggleSort(s, key))}
                          numeric
                        />
                        <SortableTh
                          label={t('stats.table.tokens')}
                          sortKey="tokens"
                          sort={daySort}
                          onSort={(key) => setDaySort((s) => toggleSort(s, key))}
                          numeric
                        />
                        <SortableTh
                          label={t('stats.table.cost')}
                          sortKey="cost"
                          sort={daySort}
                          onSort={(key) => setDaySort((s) => toggleSort(s, key))}
                          numeric
                        />
                      </tr>
                    </thead>
                    <tbody>
                      {dayRows.map((row) => (
                        <DayRow
                          key={row.day}
                          row={row}
                          locale={locale}
                          selected={selectedDay === row.day}
                          totals={totals}
                        />
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              <section className="stats-section">
                <SectionHead title={t('stats.section.models')}>
                  {showModelSearch ? (
                    <SectionSearch
                      value={modelQuery}
                      onChange={setModelQuery}
                      placeholder={t('stats.search.placeholder')}
                      ariaLabel={t('stats.search.models')}
                    />
                  ) : null}
                </SectionHead>
                <div className="stats-table-wrap">
                  <table className="table stats-table">
                    <thead>
                      <tr>
                        <th scope="col">{t('stats.table.model')}</th>
                        <SortableTh
                          label={t('stats.table.requests')}
                          sortKey="requests"
                          sort={modelSort}
                          onSort={(key) => setModelSort((s) => toggleSort(s, key))}
                          numeric
                        />
                        <SortableTh
                          label={t('stats.table.tokens')}
                          sortKey="tokens"
                          sort={modelSort}
                          onSort={(key) => setModelSort((s) => toggleSort(s, key))}
                          numeric
                        />
                        <SortableTh
                          label={t('stats.table.cost')}
                          sortKey="cost"
                          sort={modelSort}
                          onSort={(key) => setModelSort((s) => toggleSort(s, key))}
                          numeric
                        />
                      </tr>
                    </thead>
                    <tbody>
                      {modelRows.length === 0 ? (
                        <tr>
                          <td colSpan={4} className="stats-no-match">
                            {t('stats.search.empty')}
                          </td>
                        </tr>
                      ) : (
                        modelRows.map((row) => (
                          <ModelRow key={row.model} row={row} totals={totals} />
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </section>

              {!provider ? (
                <section className="stats-section">
                  <SectionHead title={t('stats.section.providers')} />
                  <div className="stats-table-wrap">
                    <table className="table stats-table">
                      <thead>
                        <tr>
                          <th scope="col">{t('stats.table.provider')}</th>
                          <SortableTh
                            label={t('stats.table.requests')}
                            sortKey="requests"
                            sort={providerSort}
                            onSort={(key) => setProviderSort((s) => toggleSort(s, key))}
                            numeric
                          />
                          <SortableTh
                            label={t('stats.table.tokens')}
                            sortKey="tokens"
                            sort={providerSort}
                            onSort={(key) => setProviderSort((s) => toggleSort(s, key))}
                            numeric
                          />
                          <SortableTh
                            label={t('stats.table.cost')}
                            sortKey="cost"
                            sort={providerSort}
                            onSort={(key) => setProviderSort((s) => toggleSort(s, key))}
                            numeric
                          />
                        </tr>
                      </thead>
                      <tbody>
                        {providerRows.map((row) => (
                          <ProviderRow key={row.provider} row={row} totals={totals} />
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              ) : null}

              {/* C4 — ajan bazlı kırılım: koordinatör + worker'lar ayrı satırda. */}
              {metrics.byAgent.length > 1 ? (
                <section className="stats-section">
                  <SectionHead title={t('stats.section.agents')}>
                    {showAgentSearch ? (
                      <SectionSearch
                        value={agentQuery}
                        onChange={setAgentQuery}
                        placeholder={t('stats.search.placeholder')}
                        ariaLabel={t('stats.search.agents')}
                      />
                    ) : null}
                  </SectionHead>
                  <div className="stats-table-wrap">
                    <table className="table stats-table">
                      <thead>
                        <tr>
                          <th scope="col">{t('stats.table.agent')}</th>
                          <SortableTh
                            label={t('stats.table.requests')}
                            sortKey="requests"
                            sort={agentSort}
                            onSort={(key) => setAgentSort((s) => toggleSort(s, key))}
                            numeric
                          />
                          <SortableTh
                            label={t('stats.table.tokens')}
                            sortKey="tokens"
                            sort={agentSort}
                            onSort={(key) => setAgentSort((s) => toggleSort(s, key))}
                            numeric
                          />
                          <SortableTh
                            label={t('stats.table.cost')}
                            sortKey="cost"
                            sort={agentSort}
                            onSort={(key) => setAgentSort((s) => toggleSort(s, key))}
                            numeric
                          />
                        </tr>
                      </thead>
                      <tbody>
                        {agentRows.length === 0 ? (
                          <tr>
                            <td colSpan={4} className="stats-no-match">
                              {t('stats.search.empty')}
                            </td>
                          </tr>
                        ) : (
                          agentRows.map((row) => (
                            <AgentRow key={row.agentId} row={row} totals={totals} />
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </section>
              ) : null}

              <ReliabilityTable rows={reliabilityRows} />
            </>
          ) : null}
        </div>

        {exportAnchor ? (
          <RowMenu
            anchor={exportAnchor}
            ariaLabel={t('stats.export.label')}
            onClose={() => setExportAnchor(null)}
            items={[
              {
                id: 'csv',
                label: t('stats.export.csv'),
                icon: 'download',
                onSelect: () => handleExport('csv'),
              },
              {
                id: 'json',
                label: t('stats.export.json'),
                icon: 'download',
                onSelect: () => handleExport('json'),
              },
            ]}
          />
        ) : null}
      </div>
    </div>
  );
}

function SummaryDelta({ delta, previous }: { delta: PeriodDelta | null; previous: string }) {
  const t = useT();
  const locale = useLocale();
  if (!delta) return null;
  let pct: string;
  try {
    pct = new Intl.NumberFormat(locale, {
      style: 'percent',
      maximumFractionDigits: 0,
    }).format(Math.abs(delta.pct));
  } catch {
    pct = `${Math.round(Math.abs(delta.pct) * 100)}%`;
  }
  if (delta.direction === 'flat') {
    return (
      <span className="stats-delta is-flat" title={t('stats.delta.label', { pct, previous })}>
        0%
      </span>
    );
  }
  const signed = `${delta.direction === 'up' ? '+' : '−'}${pct}`;
  const label = t('stats.delta.label', { pct: signed, previous });
  return (
    <span className={`stats-delta is-${delta.direction}`} title={label}>
      <span className="stats-delta-icon" aria-hidden="true">
        <Icon name="arrow-up" size="sm" />
      </span>
      {pct}
      <span className="sr-only">{label}</span>
    </span>
  );
}

function DayRow({
  row,
  locale,
  selected,
  totals,
}: {
  row: UsageDayRow;
  locale: string;
  selected: boolean;
  totals: BucketTotals;
}) {
  return (
    <tr id={`stats-day-${row.day}`} className={selected ? 'is-selected' : undefined}>
      <td className="col-day">
        <span className="cell-main">{formatDayLabel(row.timestamp, locale)}</span>
      </td>
      <ShareCell value={String(row.requests)} share={ratio(row.requests, totals.requests)} />
      <ShareCell value={formatTokens(row.tokens)} share={ratio(row.tokens, totals.tokens)} />
      <ShareCell value={formatCost(row.cost)} share={ratio(row.cost, totals.cost)} />
    </tr>
  );
}

function ModelRow({ row, totals }: { row: UsageModelRow; totals: BucketTotals }) {
  return (
    <tr>
      <td>
        <span className="cell-main">{row.model}</span>
        {row.provider ? <span className="cell-sub">{row.provider}</span> : null}
      </td>
      <ShareCell value={String(row.requests)} share={ratio(row.requests, totals.requests)} />
      <ShareCell value={formatTokens(row.tokens)} share={ratio(row.tokens, totals.tokens)} />
      <ShareCell value={formatCost(row.cost)} share={ratio(row.cost, totals.cost)} />
    </tr>
  );
}

function ProviderRow({ row, totals }: { row: UsageProviderRow; totals: BucketTotals }) {
  return (
    <tr>
      <td>
        <span className="cell-main">{row.provider}</span>
      </td>
      <ShareCell value={String(row.requests)} share={ratio(row.requests, totals.requests)} />
      <ShareCell value={formatTokens(row.tokens)} share={ratio(row.tokens, totals.tokens)} />
      <ShareCell value={formatCost(row.cost)} share={ratio(row.cost, totals.cost)} />
    </tr>
  );
}

/** C4 — ajan satırı: `lead` koordinatördür, diğerleri worker profil kimliği. */
function AgentRow({ row, totals }: { row: UsageAgentRow; totals: BucketTotals }) {
  const t = useT();
  return (
    <tr>
      <td>
        <span className="cell-main">
          {row.agentId === 'lead' ? t('stats.agent.lead') : row.agentId}
        </span>
        {row.models.length > 0 ? <span className="cell-sub">{row.models.join(', ')}</span> : null}
      </td>
      <ShareCell value={String(row.requests)} share={ratio(row.requests, totals.requests)} />
      <ShareCell value={formatTokens(row.tokens)} share={ratio(row.tokens, totals.tokens)} />
      <ShareCell value={formatCost(row.cost)} share={ratio(row.cost, totals.cost)} />
    </tr>
  );
}

function downloadText(text: string, filename: string, mime: string): void {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}
