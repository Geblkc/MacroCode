import type { CSSProperties } from 'react';
import { useLocale, useT } from '../../lib/i18n';
import { formatTokens } from '../../lib/pricing';
import type { TokenComposition as Composition } from '../../lib/stats';

const PARTS = [
  { key: 'input', labelKey: 'stats.composition.input' },
  { key: 'output', labelKey: 'stats.composition.output' },
  { key: 'reasoning', labelKey: 'stats.composition.reasoning' },
  { key: 'cacheRead', labelKey: 'stats.composition.cacheRead' },
  { key: 'cacheWrite', labelKey: 'stats.composition.cacheWrite' },
] as const;

function formatShare(value: number, locale: string): string {
  try {
    return new Intl.NumberFormat(locale, {
      style: 'percent',
      maximumFractionDigits: 0,
    }).format(value);
  } catch {
    return `${Math.round(value * 100)}%`;
  }
}

/** Token bileşimi: yığılmış tek çubuk + değerli açıklama satırı. */
export default function TokenComposition({ composition }: { composition: Composition }) {
  const t = useT();
  const locale = useLocale();
  const total = composition.total;
  const parts = PARTS.map((part) => ({
    ...part,
    value: composition[part.key],
    label: t(part.labelKey),
  }));
  const visible = parts.filter((p) => p.value > 0);

  return (
    <section className="stats-section stats-composition">
      <h3>{t('stats.composition.title')}</h3>
      <div
        className="stats-composition-bar"
        role="img"
        aria-label={visible.map((p) => `${p.label} ${formatTokens(p.value)}`).join(', ')}
      >
        {visible.map((part) => (
          <span
            key={part.key}
            className={`stats-composition-seg is-${part.key}`}
            style={{ '--w': `${total > 0 ? (part.value / total) * 100 : 0}%` } as CSSProperties}
          />
        ))}
      </div>
      <div className="stats-composition-legend">
        {visible.map((part) => (
          <span key={part.key} className="stats-composition-legend-item">
            <span className={`stats-composition-dot is-${part.key}`} aria-hidden="true" />
            <span>{part.label}</span>
            <span className="stats-composition-value">{formatTokens(part.value)}</span>
            <span className="stats-composition-pct">
              {formatShare(total > 0 ? part.value / total : 0, locale)}
            </span>
          </span>
        ))}
      </div>
    </section>
  );
}
