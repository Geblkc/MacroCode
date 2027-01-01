import { memo } from 'react';
import { useT } from '../lib/i18n';
import type { TranslationKey } from '../lib/i18n';
import { useDockStore, type DockTab } from '../store/dock';
import { useSettingsStore } from '../store/settings';
import { useAgentActivityStore } from '../store/agentActivity';
import { useSessionStore } from '../store/session';
import { Icon, type IconName } from './icons';

export type WorkspaceView = 'chat' | 'editor';

interface Props {
  onOpenSettings: () => void;
  /** Görevleri açar: sağ dock'un Özet sekmesi (görev listesi oradadır). */
  onTasksClick?: () => void;
  /** Ana kolondaki görünüm (sohbet / Agent Manager). */
  view: WorkspaceView;
  onViewChange: (view: WorkspaceView) => void;
}

interface RailItem {
  id: string;
  icon: IconName;
  labelKey: TranslationKey;
  /** Dock sekmesine bağlı öğeler: tıklama paneli açar/kapatır. */
  tab?: DockTab;
  /** Ana kolon görünümüne bağlı öğeler: tıklama görünümü değiştirir. */
  view?: WorkspaceView;
}

/**
 * Sol ikon rayı — `design/UI.html` prototipindeki 52px'lik dikey gezinme.
 *
 * Davranış mevcut kısayol/rozet semantiğiyle **aynıdır**: Git/Bağlam/Geçmiş
 * öğeleri `useDockStore.toggleAt` üzerinden sağ dock sekmesini açar/kapatır
 * (sağ dock sekme durumuyla tek kaynak). Görevler öğesi sağ dock'un Özet
 * sekmesini açar (görev listesi orada yaşar); çalışan ajan varken nokta
 * rozeti taşır.
 */
function Rail({ onOpenSettings, onTasksClick, view, onViewChange }: Props) {
  const t = useT();
  const dockOpen = useDockStore((s) => s.open);
  const dockTab = useDockStore((s) => s.tab);
  const toggleAt = useDockStore((s) => s.toggleAt);
  const sidebarCollapsed = useSettingsStore((s) => s.sidebarCollapsed);
  const setSidebarCollapsed = useSettingsStore((s) => s.setSidebarCollapsed);
  // Sağ panel sekmeleri ayarlardan gizlenebilir; ray da o öğeleri göstermez.
  const hiddenDockTabs = useSettingsStore((s) => s.hiddenDockTabs);

  // Aktif oturumda çalışan ajan var mı? (nokta rozeti)
  const activeSessionId = useSessionStore((s) => s.activeSessionId);
  const agentRunning = useAgentActivityStore((s) =>
    activeSessionId ? Boolean(s.activities[activeSessionId]) : false,
  );

  // İlk grup: ana kolon görünümleri (Sohbet/Ajanlar) + görevler kısayolu.
  // Görevler artık sağ dock'un Özet sekmesini hedefler (trend: dock bağımlı).
  const primary: RailItem[] = [
    { id: 'chat', icon: 'message', labelKey: 'rail.chat', view: 'chat' },
    { id: 'editor', icon: 'file-code', labelKey: 'rail.editor', view: 'editor' },
    { id: 'tasks', icon: 'list-checks', labelKey: 'rail.tasks' },
  ];

  // İkinci grup: sağ dock sekmeleri. Ayarlar → Görünüm'de gizlenen sekmeler
  // ray'de de görünmez (tek kaynak: `hiddenDockTabs`).
  const allPanels: RailItem[] = [
    { id: 'artifacts', icon: 'spark', labelKey: 'rail.artifacts', tab: 'artifacts' },
    { id: 'git', icon: 'branch', labelKey: 'rail.git', tab: 'changes' },
    { id: 'terminal', icon: 'terminal', labelKey: 'rail.terminal', tab: 'terminal' },
    { id: 'context', icon: 'activity', labelKey: 'rail.context', tab: 'context' },
    { id: 'team', icon: 'users', labelKey: 'rail.team', tab: 'team' },
    { id: 'overview', icon: 'bar-chart', labelKey: 'rail.overview', tab: 'overview' },
    { id: 'history', icon: 'clock', labelKey: 'rail.history', tab: 'history' },
  ];
  const panels = allPanels.filter((item) => !item.tab || !hiddenDockTabs.includes(item.tab));

  const renderItem = (item: RailItem) => {
    const active = item.tab
      ? dockOpen && dockTab === item.tab
      : item.view
        ? view === item.view
        : // Görevler: hedefi sağ dock'un Özet sekmesi olduğu için o sekme
          // açıkken etkin görünür (tek kaynak: dock store).
          item.id === 'tasks'
          ? dockOpen && dockTab === 'overview'
          : false;
    const showDot = item.id === 'tasks' && agentRunning;
    const label = t(item.labelKey);
    return (
      <button
        key={item.id}
        type="button"
        className={`rail-btn${active ? ' active' : ''}`}
        aria-label={label}
        aria-pressed={item.tab || item.id === 'tasks' ? active : undefined}
        onClick={() => {
          if (item.tab) {
            toggleAt(item.tab);
            return;
          }
          if (item.view) {
            onViewChange(item.view);
            return;
          }
          if (item.id === 'tasks') onTasksClick?.();
        }}
      >
        <Icon name={item.icon} size="sm" className="rail-ico" />
        {showDot ? <span className="rail-dot" aria-hidden="true" /> : null}
        <span className="rail-tip" aria-hidden="true">
          {label}
        </span>
      </button>
    );
  };

  const sidebarLabel = sidebarCollapsed ? t('rail.expandSidebar') : t('rail.collapseSidebar');

  return (
    <nav className="rail" aria-label={t('rail.ariaLabel')}>
      {primary.map(renderItem)}
      <div className="rail-divider" aria-hidden="true" />
      {panels.map(renderItem)}
      <div className="rail-spacer" aria-hidden="true" />
      <button
        type="button"
        className="rail-btn"
        aria-label={sidebarLabel}
        aria-pressed={!sidebarCollapsed}
        onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
      >
        <Icon name="panel" size="sm" className="rail-ico" />
        <span className="rail-tip" aria-hidden="true">
          {t('rail.sidebar')}
        </span>
      </button>
      <button
        type="button"
        className="rail-btn"
        aria-label={t('rail.settings')}
        onClick={onOpenSettings}
      >
        <Icon name="settings" size="sm" className="rail-ico" />
        <span className="rail-tip" aria-hidden="true">
          {t('rail.settings')}
        </span>
      </button>
    </nav>
  );
}

export default memo(Rail);
