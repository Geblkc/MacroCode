import { useT } from '../../lib/i18n';
import { useSessionInsights } from '../../hooks/useSessionInsights';
import { Icon } from '../icons';
import UsageDetails from './UsageDetails';
import TasksSection from './TasksSection';
import FilesSection from './FilesSection';

/**
 * Genel bakış paneli — eski Bağlam paneli içeriği: token/maliyet, görevler ve
 * agent'ın değiştirdiği dosyalar. Canlı akış Bağlam sekmesinde kalır.
 */
export default function OverviewPanel() {
  const t = useT();
  const { hasSession, name, model, provider, insights, context, activePrice } =
    useSessionInsights();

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

      <UsageDetails
        insights={insights}
        context={context}
        activePrice={activePrice}
        model={model}
        defaultOpen
      />
      <TasksSection tasks={insights.tasks} />
      <FilesSection files={insights.files} />
    </div>
  );
}
