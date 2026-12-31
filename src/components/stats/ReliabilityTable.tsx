import { useLocale, useT } from '../../lib/i18n';
import { formatDurationMs } from '../../lib/stats';
import type { UsageReliabilityRow } from '../../lib/stats';

function formatShare(value: number, locale: string): string {
  try {
    return new Intl.NumberFormat(locale, {
      style: 'percent',
      maximumFractionDigits: 1,
    }).format(value);
  } catch {
    return `${(value * 100).toFixed(1)}%`;
  }
}

/** Güvenilirlik ve gecikme tablosu — model bazında (ölçülen istekler). */
export default function ReliabilityTable({ rows }: { rows: UsageReliabilityRow[] }) {
  const t = useT();
  const locale = useLocale();
  if (rows.length === 0) return null;

  return (
    <section className="stats-section">
      <h3>{t('stats.section.reliability')}</h3>
      <div className="stats-table-wrap">
        <table className="table stats-table stats-reliability">
          <thead>
            <tr>
              <th scope="col">{t('stats.table.model')}</th>
              <th scope="col" className="num">
                {t('stats.table.measured')}
              </th>
              <th scope="col" className="num">
                {t('stats.table.failure')}
              </th>
              <th scope="col" className="num">
                {t('stats.table.latencyP50')}
              </th>
              <th scope="col" className="num">
                {t('stats.table.latencyP95')}
              </th>
              <th scope="col" className="num">
                {t('stats.table.ttftP50')}
              </th>
              <th scope="col" className="num">
                {t('stats.table.ttftP95')}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const failures = row.error + row.rateLimited + row.timeout;
              const breakdown = t('stats.reliability.breakdown', {
                error: row.error,
                limited: row.rateLimited,
                timeout: row.timeout,
                cancelled: row.cancelled,
              });
              return (
                <tr key={row.model}>
                  <td>
                    <span className="cell-main">{row.model}</span>
                    {row.provider ? <span className="cell-sub">{row.provider}</span> : null}
                  </td>
                  <td className="num">{row.measured}</td>
                  <td className="num" title={breakdown}>
                    <span className="cell-main">{formatShare(row.failureRate, locale)}</span>
                    <span className="cell-sub">
                      {failures}/{row.measured}
                    </span>
                  </td>
                  <td
                    className="num"
                    title={t('stats.reliability.avgLatency', {
                      value: formatDurationMs(row.avgLatencyMs),
                    })}
                  >
                    {formatDurationMs(row.p50LatencyMs)}
                  </td>
                  <td className="num">{formatDurationMs(row.p95LatencyMs)}</td>
                  <td
                    className="num"
                    title={t('stats.reliability.avgTtft', {
                      value: formatDurationMs(row.avgTtftMs),
                    })}
                  >
                    {formatDurationMs(row.p50TtftMs)}
                  </td>
                  <td className="num">{formatDurationMs(row.p95TtftMs)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
