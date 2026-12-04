import { useCallback, useEffect, useRef } from 'react';
import type { KeyboardEvent } from 'react';
import { useT } from '../../lib/i18n';
import type { TranslationKey } from '../../lib/i18n';
import { nextTabIndex } from '../../lib/tabNav';
import { useDockStore, type DockTab } from '../../store/dock';
import { useGitStore } from '../../store/git';
import { useWorkspaceStore } from '../../store/workspace';
import { Icon, type IconName } from '../icons';
import GitPanel from '../git/GitPanel';
import type { GitConfirmFn } from '../git/types';
import ContextPanel from '../context/ContextPanel';
import OverviewPanel from '../context/OverviewPanel';
import SessionHistoryPanel from '../SessionHistoryPanel';
import ArtifactsPane from './ArtifactsPane';
import BrowserPane from './BrowserPane';
import TerminalPane from './TerminalPane';

interface Props {
  confirm: GitConfirmFn;
  /** Artifacts sekmesinden snapshot geri yükleme (onay akışı App'te). */
  onRestoreSnapshot?: (id: string) => void;
}

const TABS: Array<{ id: DockTab; labelKey: TranslationKey; icon: IconName }> = [
  { id: 'artifacts', labelKey: 'dock.tab.artifacts', icon: 'spark' },
  { id: 'changes', labelKey: 'dock.tab.changes', icon: 'branch' },
  { id: 'browser', labelKey: 'dock.tab.browser', icon: 'globe' },
  { id: 'terminal', labelKey: 'dock.tab.terminal', icon: 'terminal' },
  { id: 'context', labelKey: 'dock.tab.context', icon: 'activity' },
  { id: 'overview', labelKey: 'dock.tab.overview', icon: 'bar-chart' },
  { id: 'history', labelKey: 'dock.tab.history', icon: 'clock' },
];

/**
 * Sağ dock — Artifacts, Değişiklikler, Tarayıcı, Terminal, Bağlam, Genel bakış
 * ve Oturum geçmişi sekmelerini aynı panel/genişlikte barındırır. Yeniden boyutlandırma
 * ve kapatma burada; sekme içerikleri kendi bileşenlerinde kalır.
 */
export default function RightDock({ confirm, onRestoreSnapshot }: Props) {
  const t = useT();
  const open = useDockStore((s) => s.open);
  const width = useDockStore((s) => s.width);
  const tab = useDockStore((s) => s.tab);
  const setWidth = useDockStore((s) => s.setWidth);
  const setTab = useDockStore((s) => s.setTab);
  const setOpen = useDockStore((s) => s.setOpen);

  const root = useWorkspaceStore((s) => s.root);
  const gitLoading = useGitStore((s) => s.loading);
  const refreshGit = useGitStore((s) => s.refresh);
  const tabsRef = useRef<HTMLDivElement | null>(null);
  const tabBtnRefs = useRef<Array<HTMLButtonElement | null>>([]);

  /** Faz 6: sekme şeridi klavyeyle gezinilebilir (↑↓←→ / Home / End). */
  const onTabKeyDown = useCallback(
    (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
      const next = nextTabIndex(e.key, index, TABS.length);
      if (next < 0) return;
      e.preventDefault();
      setTab(TABS[next].id);
      tabBtnRefs.current[next]?.focus();
    },
    [setTab],
  );

  /**
   * Sekme şeridi dar dock'ta yatay kayar. Aktif sekme her zaman görünür
   * olmalı; aksi halde klavye/ray ile açılan sekme ekran dışında kalır.
   */
  useEffect(() => {
    const strip = tabsRef.current;
    if (!strip) return;
    const active = strip.querySelector<HTMLElement>('[aria-selected="true"]');
    active?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [tab, open]);

  const startResize = useCallback(
    (e: React.PointerEvent) => {
      e.preventDefault();
      const onMove = (ev: PointerEvent) => {
        setWidth(window.innerWidth - ev.clientX);
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        document.body.classList.remove('dock-resizing');
      };
      document.body.classList.add('dock-resizing');
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    },
    [setWidth],
  );

  if (!open) return null;

  return (
    <aside className="right-dock" style={{ width }} aria-label={t('dock.title')} data-tab={tab}>
      <div
        className="dock-resize"
        onPointerDown={startResize}
        role="separator"
        aria-orientation="vertical"
        title={t('dock.resize')}
      />

      <div className="dock-head">
        <div className="dock-tabs" role="tablist" aria-label={t('dock.title')} ref={tabsRef}>
          {TABS.map((item, i) => (
            <button
              key={item.id}
              role="tab"
              id={`dock-tab-${item.id}`}
              aria-selected={tab === item.id}
              aria-controls="dock-content"
              tabIndex={tab === item.id ? 0 : -1}
              className={`dock-tab${tab === item.id ? ' active' : ''}`}
              onClick={() => setTab(item.id)}
              onKeyDown={(e) => onTabKeyDown(e, i)}
              title={t(item.labelKey)}
              ref={(el) => {
                tabBtnRefs.current[i] = el;
              }}
            >
              <Icon name={item.icon} size="sm" />
              <span className="dock-tab-label">{t(item.labelKey)}</span>
            </button>
          ))}
        </div>
        <div className="dock-head-actions">
          {tab === 'changes' ? (
            <button
              className="icon-btn"
              title={t('common.refresh')}
              aria-label={t('common.refresh')}
              onClick={() => void refreshGit(root)}
              disabled={gitLoading}
            >
              <Icon name="refresh" size="sm" />
            </button>
          ) : null}
          <button
            className="icon-btn"
            title={t('common.close')}
            aria-label={t('common.close')}
            onClick={() => setOpen(false)}
          >
            <Icon name="x" size="sm" />
          </button>
        </div>
      </div>

      <div
        className="dock-content"
        id="dock-content"
        role="tabpanel"
        tabIndex={0}
        aria-labelledby={`dock-tab-${tab}`}
      >
        {tab === 'artifacts' ? (
          <ArtifactsPane
            onOpenChanges={() => setTab('changes')}
            onRestoreSnapshot={onRestoreSnapshot}
          />
        ) : tab === 'changes' ? (
          <GitPanel confirm={confirm} />
        ) : tab === 'browser' ? (
          <BrowserPane />
        ) : tab === 'terminal' ? (
          <TerminalPane />
        ) : tab === 'context' ? (
          <ContextPanel />
        ) : tab === 'overview' ? (
          <OverviewPanel />
        ) : (
          <SessionHistoryPanel />
        )}
      </div>
    </aside>
  );
}
