import { useCallback, useEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { useT } from '../../lib/i18n';
import type { TranslationKey } from '../../lib/i18n';
import { nextTabIndex } from '../../lib/tabNav';
import { useDockStore, DOCK_MIN_WIDTH, DOCK_MAX_WIDTH, type DockTab } from '../../store/dock';
import { useGitStore } from '../../store/git';
import { useWorkspaceStore } from '../../store/workspace';
import { Icon } from '../icons';
import GitPanel from '../git/GitPanel';
import type { GitConfirmFn } from '../git/types';
import ContextPanel from '../context/ContextPanel';
import OverviewPanel from '../context/OverviewPanel';
import SessionHistoryPanel from '../SessionHistoryPanel';
import ArtifactsPane from './ArtifactsPane';
import BrowserPane from './BrowserPane';
import TerminalPane from './TerminalPane';
import TeamPane from './team/TeamPane';
import AcpPane from '../acp/AcpPane';

interface Props {
  confirm: GitConfirmFn;
  /** Artifacts sekmesinden snapshot geri yükleme (onay akışı App'te). */
  onRestoreSnapshot?: (id: string) => void;
  /** Takım sekmesindeki model seçiciden ayarları açar. */
  onOpenSettings?: () => void;
  /**
   * Kapsam dışı bir sohbeti **kendi klasörüne geçerek** açar.
   * `false` → geçiş yapılamadı (klasör yok / çalışan iş var); panel uyarır.
   */
  onOpenSessionInScope?: (sessionId: string) => Promise<boolean>;
}

/**
 * 7 sekme tam etiketlerle en geniş dock'a (560px) bile sığmıyor. Şeritte
 * kısa etiket gösterilir; tam ad `title` ve `aria-label` ile korunur.
 */
const TABS: Array<{ id: DockTab; labelKey: TranslationKey; shortKey: TranslationKey }> = [
  { id: 'artifacts', labelKey: 'dock.tab.artifacts', shortKey: 'dock.tab.artifacts.short' },
  { id: 'changes', labelKey: 'dock.tab.changes', shortKey: 'dock.tab.changes.short' },
  { id: 'browser', labelKey: 'dock.tab.browser', shortKey: 'dock.tab.browser.short' },
  { id: 'terminal', labelKey: 'dock.tab.terminal', shortKey: 'dock.tab.terminal.short' },
  { id: 'context', labelKey: 'dock.tab.context', shortKey: 'dock.tab.context.short' },
  { id: 'team', labelKey: 'dock.tab.team', shortKey: 'dock.tab.team.short' },
  { id: 'acp', labelKey: 'dock.tab.acp', shortKey: 'dock.tab.acp.short' },
  { id: 'overview', labelKey: 'dock.tab.overview', shortKey: 'dock.tab.overview.short' },
  { id: 'history', labelKey: 'dock.tab.history', shortKey: 'dock.tab.history.short' },
];

/**
 * Sağ dock — Artifacts, Değişiklikler, Tarayıcı, Terminal, Bağlam, Genel bakış
 * ve Oturum geçmişi sekmelerini aynı panel/genişlikte barındırır. Yeniden boyutlandırma
 * ve kapatma burada; sekme içerikleri kendi bileşenlerinde kalır.
 */
export default function RightDock({
  confirm,
  onRestoreSnapshot,
  onOpenSettings,
  onOpenSessionInScope,
}: Props) {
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
  // Ziyaret edilen paneller mount'ta kalır (arama/filtre/scroll sekme değişiminde
  // kaybolmasın) — SettingsModal'ın visited deseniyle aynı.
  const [visited, setVisited] = useState<DockTab[]>(() => [tab]);
  useEffect(() => {
    setVisited((v) => (v.includes(tab) ? v : [...v, tab]));
  }, [tab]);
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

  // Klavyeyle yeniden boyutlandırma: sol ok dock'u genişletir, sağ ok daraltır.
  const onResizeKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      const step = e.shiftKey ? 40 : 10;
      let next: number | null = null;
      if (e.key === 'ArrowLeft') next = width + step;
      else if (e.key === 'ArrowRight') next = width - step;
      else if (e.key === 'Home') next = DOCK_MIN_WIDTH;
      else if (e.key === 'End') next = DOCK_MAX_WIDTH;
      if (next === null) return;
      e.preventDefault();
      setWidth(next);
    },
    [width, setWidth],
  );

  if (!open) return null;

  return (
    <aside className="right-dock" style={{ width }} aria-label={t('dock.title')} data-tab={tab}>
      <div
        className="dock-resize"
        onPointerDown={startResize}
        onKeyDown={onResizeKeyDown}
        role="separator"
        tabIndex={0}
        aria-orientation="vertical"
        aria-label={t('dock.resize')}
        aria-valuemin={DOCK_MIN_WIDTH}
        aria-valuemax={DOCK_MAX_WIDTH}
        aria-valuenow={width}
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
              aria-label={t(item.labelKey)}
              ref={(el) => {
                tabBtnRefs.current[i] = el;
              }}
            >
              <span className="dock-tab-label">{t(item.shortKey)}</span>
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
        {visited.includes('artifacts') && (
          <div className="dock-pane" hidden={tab !== 'artifacts'}>
            <ArtifactsPane
              onOpenChanges={() => setTab('changes')}
              onRestoreSnapshot={onRestoreSnapshot}
            />
          </div>
        )}
        {visited.includes('changes') && (
          <div className="dock-pane" hidden={tab !== 'changes'}>
            <GitPanel confirm={confirm} active={tab === 'changes'} />
          </div>
        )}
        {visited.includes('browser') && (
          <div className="dock-pane" hidden={tab !== 'browser'}>
            <BrowserPane />
          </div>
        )}
        {visited.includes('terminal') && (
          <div className="dock-pane" hidden={tab !== 'terminal'}>
            <TerminalPane />
          </div>
        )}
        {visited.includes('context') && (
          <div className="dock-pane" hidden={tab !== 'context'}>
            <ContextPanel />
          </div>
        )}
        {visited.includes('team') && (
          <div className="dock-pane" hidden={tab !== 'team'}>
            <TeamPane onOpenSettings={onOpenSettings} />
          </div>
        )}
        {visited.includes('acp') && (
          <div className="dock-pane" hidden={tab !== 'acp'}>
            <AcpPane onOpenSettings={onOpenSettings} />
          </div>
        )}
        {visited.includes('overview') && (
          <div className="dock-pane" hidden={tab !== 'overview'}>
            <OverviewPanel />
          </div>
        )}
        {visited.includes('history') && (
          <div className="dock-pane" hidden={tab !== 'history'}>
            <SessionHistoryPanel onOpenSessionInScope={onOpenSessionInScope} />
          </div>
        )}
      </div>
    </aside>
  );
}
