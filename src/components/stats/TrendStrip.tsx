import { useRef, type CSSProperties, type KeyboardEvent } from 'react';
import { useLocale, useT } from '../../lib/i18n';
import { formatCost, formatTokens } from '../../lib/pricing';
import { formatDayLabel } from '../../lib/stats';
import type { UsageDayRow } from '../../lib/stats';
import Segmented from '../Segmented';

export type TrendMetric = 'cost' | 'tokens' | 'requests';

const METRIC_ITEMS: {
  id: TrendMetric;
  labelKey: 'stats.trend.cost' | 'stats.trend.tokens' | 'stats.trend.requests';
}[] = [
  { id: 'cost', labelKey: 'stats.trend.cost' },
  { id: 'tokens', labelKey: 'stats.trend.tokens' },
  { id: 'requests', labelKey: 'stats.trend.requests' },
];

interface Props {
  /** Aralıktaki tüm günler (eskiden yeniye; boş günler sıfır). */
  series: UsageDayRow[];
  metric: TrendMetric;
  onMetricChange: (metric: TrendMetric) => void;
  selectedDay: string | null;
  onSelectDay: (day: string | null) => void;
}

function metricValue(row: UsageDayRow, metric: TrendMetric): number {
  if (metric === 'cost') return row.cost;
  if (metric === 'tokens') return row.tokens;
  return row.requests;
}

/** Trend şeridi: ince, tıklanabilir günlük çubuklar + ölçüt seçici. */
export default function TrendStrip({
  series,
  metric,
  onMetricChange,
  selectedDay,
  onSelectDay,
}: Props) {
  const t = useT();
  const locale = useLocale();
  const barRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const values = series.map((row) => metricValue(row, metric));
  const max = Math.max(0, ...values);

  const formatValue = (row: UsageDayRow) => {
    if (metric === 'cost') return formatCost(row.cost);
    if (metric === 'tokens') return formatTokens(row.tokens);
    return String(row.requests);
  };

  const selectedIndex = selectedDay ? series.findIndex((r) => r.day === selectedDay) : -1;
  const selectedRow = selectedIndex >= 0 ? series[selectedIndex] : null;

  // Roving tabindex: seçili gün, yoksa son veri günü odak noktası.
  let tabbableIndex = selectedIndex;
  if (tabbableIndex < 0) {
    for (let i = series.length - 1; i >= 0; i--) {
      if (series[i].requests > 0) {
        tabbableIndex = i;
        break;
      }
    }
  }

  const move = (dir: 1 | -1) => {
    const start = selectedIndex >= 0 ? selectedIndex : dir > 0 ? -1 : series.length;
    let i = start + dir;
    while (i >= 0 && i < series.length && series[i].requests <= 0) i += dir;
    if (i < 0 || i >= series.length) return;
    onSelectDay(series[i].day);
    barRefs.current[i]?.focus();
  };

  const jumpTo = (edge: 'first' | 'last') => {
    const indices = series.map((row, i) => (row.requests > 0 ? i : -1)).filter((i) => i >= 0);
    const i = edge === 'first' ? indices[0] : indices[indices.length - 1];
    if (i === undefined) return;
    onSelectDay(series[i].day);
    barRefs.current[i]?.focus();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      move(-1);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      move(1);
    } else if (e.key === 'Home') {
      e.preventDefault();
      jumpTo('first');
    } else if (e.key === 'End') {
      e.preventDefault();
      jumpTo('last');
    }
  };

  return (
    <section className="stats-section stats-trend">
      <div className="stats-trend-head">
        <h3>{t('stats.trend.title')}</h3>
        {selectedRow ? (
          <span className="stats-trend-selected">
            {formatDayLabel(selectedRow.timestamp, locale)} · {formatValue(selectedRow)}
          </span>
        ) : null}
        <span className="spacer" />
        <Segmented
          items={METRIC_ITEMS.map((m) => ({ id: m.id, label: t(m.labelKey) }))}
          value={metric}
          onChange={(id) => onMetricChange(id as TrendMetric)}
          ariaLabel={t('stats.trend.metric')}
        />
      </div>
      <div
        className="stats-trend-bars"
        role="group"
        aria-label={t('stats.trend.title')}
        onKeyDown={onKeyDown}
      >
        {series.map((row, i) => {
          const hasData = row.requests > 0;
          if (!hasData) {
            return <span key={row.day} className="stats-trend-bar is-empty" aria-hidden="true" />;
          }
          const pct = max > 0 ? (values[i] / max) * 100 : 0;
          const dayLabel = formatDayLabel(row.timestamp, locale);
          const label = `${dayLabel} · ${t('stats.trend.cost')} ${formatCost(row.cost)} · ${t('stats.trend.tokens')} ${formatTokens(row.tokens)} · ${t('stats.trend.requests')} ${row.requests}`;
          const selected = selectedDay === row.day;
          return (
            <button
              key={row.day}
              ref={(el) => {
                barRefs.current[i] = el;
              }}
              type="button"
              className={`stats-trend-bar${selected ? ' is-selected' : ''}`}
              style={{ '--h': `${Math.max(pct, 4)}%` } as CSSProperties}
              title={label}
              aria-label={label}
              aria-pressed={selected}
              tabIndex={i === tabbableIndex ? 0 : -1}
              onClick={() => onSelectDay(selected ? null : row.day)}
            />
          );
        })}
      </div>
    </section>
  );
}
