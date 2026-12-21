import { useT } from '../../lib/i18n';
import { useActiveAgentActivity } from '../../hooks/useAgentActivity';
import { useSessionInsights } from '../../hooks/useSessionInsights';
import { Icon } from '../icons';
import LiveRun from './LiveRun';

interface Props {
  /** Dock sekmesi aktif mi (gizliyken canlı sayaç tick atmaz). */
  active?: boolean;
}

/** Bağlam paneli — agent'ın canlı araç akışı. */
export default function ContextPanel({ active = true }: Props) {
  const t = useT();
  const { hasSession, name, model, provider, insights } = useSessionInsights();
  const activity = useActiveAgentActivity();

  if (!hasSession) {
    return (
      <div className="ctx-scroll">
        <div className="ctx-empty">
          <Icon name="activity" size="lg" />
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

      <LiveRun insights={insights} activity={activity} active={active} />
    </div>
  );
}
