import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { usePersistedScroll } from '../../hooks/usePersistedScroll';
import { useT } from '../../lib/i18n';
import { nextTabIndex } from '../../lib/tabNav';
import {
  useDockStore,
  DOCK_MIN_WIDTH,
  DOCK_MAX_WIDTH,
  DOCK_TAB_META,
  resolveDockTab,
  visibleDockTabs,
  type DockTab,
} from '../../store/dock';
import { useGitStore } from '../../store/git';
import { useSettingsStore } from '../../store/settings';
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
  /** Oturum geçmişinden bir sohbet açıldı (App görünümü sohbete çevirir). */
  onSessionSelected?: (sessionId: string) => void;
}

/**
 * Sekme şeridi Ayarlar → Görünüm'de gizlenen sekmeleri çizmez. Etiketler
 * `DOCK_TAB_META` tablosundan gelir (ray ve ayarlar listesiyle tek kaynak).
 */

/**
 * Faz 7 (P1-C) — dock sekmesi kapsayıcısı.
 *
 * Koşullu render edilen paneller sekme değişiminde unmount/remount olur;
 * kullanıcının scroll konumu kaybolmasın diye pane başına hatırlanır
 * (`usePersistedScroll`). `hidden` yalnız canlı tutulan sekmelerde etkilidir.
 */
function DockPane({
  tab,
  active,
  children,
}: {
  tab: DockTab;
  active: boolean;
  children: ReactNode;
}) {
  const { ref, onScrollCapture } = usePersistedScroll<HTMLDivElement>(`dock:${tab}`);
  return (
    <div className="dock-pane" hidden={!active} ref={ref} onScrollCapture={onScrollCapture}>
      {children}
    </div>
  );
}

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
  onSessionSelected,
}: Props) {
  const t = useT();
  const open = useDockStore((s) => s.open);
  const width = useDockStore((s) => s.width);
  const tab = useDockStore((s) => s.tab);
  const setWidth = useDockStore((s) => s.setWidth);
  const setTab = useDockStore((s) => s.setTab);
  const setOpen = useDockStore((s) => s.setOpen);

  const hiddenTabs = useSettingsStore((s) => s.hiddenDockTabs);

  const root = useWorkspaceStore((s) => s.root);
  const gitLoading = useGitStore((s) => s.loading);
  const refreshGit = useGitStore((s) => s.refresh);

  /**
   * Ayarlar → Görünüm'den gizlenen sekmeler şeritte çizilmez. Aktif sekme
   * gizlenmişse ilk görünür sekmeye düşülür (boş panel açılmaz).
   */
  const shownTabs = useMemo(() => visibleDockTabs(hiddenTabs), [hiddenTabs]);
  const activeTab = useMemo(() => resolveDockTab(tab, hiddenTabs), [tab, hiddenTabs]);
  useEffect(() => {
    if (activeTab !== tab) setTab(activeTab);
  }, [activeTab, tab, setTab]);

  /**
   * Faz 7 (P1-C) — **koşullu render** ile "visited" sözleşmesi.
   *
   * Önceden ziyaret edilen her panel DOM'da (`hidden`) kalıyordu; gizli
   * paneller de her streaming deltasında render oluyordu (`TerminalPane`'nin
   * `collectCommands`, `ArtifactsPane`'nin `buildSessionArtifacts`, gizli
   * dock'ta bile `useSessionInsights` tüketicileri). Bu, sekme sayısıyla
   * doğrusal artan boşa iş demekti.
   *
   * Ağır/girdisiz paneller artık **yalnız aktifken** mount edilir (scroll
   * ofseti panel kapsayıcısında hatırlanır — bkz. `usePersistedScroll`).
   * Kullanıcı girdisi taşıyan paneller canlı tutulur:
   * `changes` (commit mesajı), `team` (ajan taslakları), `acp` (oturum),
   * `terminal` (açık komut), `history` (arama/filtre).
   */
  const KEEP_ALIVE_TABS: ReadonlySet<DockTab> = useMemo(
    () => new Set<DockTab>(['changes', 'team', 'acp', 'terminal', 'history']),
    [],
  );
  // Ziyaret edilen paneller mount'ta kalır (arama/filtre/scroll sekme değişiminde
  // kaybolmasın) — SettingsModal'ın visited deseniyle aynı.
  const [visited, setVisited] = useState<DockTab[]>(() => [activeTab]);
  useEffect(() => {
    setVisited((v) => (v.includes(activeTab) ? v : [...v, activeTab]));
  }, [activeTab]);
  const isMounted = useCallback(
    (tab: DockTab) => activeTab === tab || (KEEP_ALIVE_TABS.has(tab) && visited.includes(tab)),
    [activeTab, KEEP_ALIVE_TABS, visited],
  );
  const tabsRef = useRef<HTMLDivElement | null>(null);
  const tabBtnRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const indicatorRef = useRef<HTMLSpanElement | null>(null);

  /** Aktif sekme göstergesini ölçüp `translateX` + `width` ile yumuşakça kaydırır. */
  const syncIndicator = useCallback(() => {
    const strip = tabsRef.current;
    const ind = indicatorRef.current;
    if (!strip || !ind) return;
    const idx = shownTabs.indexOf(activeTab);
    const btn = idx >= 0 ? tabBtnRefs.current[idx] : null;
    if (!btn) {
      ind.style.opacity = '0';
      return;
    }
    const pad = 8;
    const left = btn.offsetLeft + pad;
    const w = Math.max(0, btn.offsetWidth - pad * 2);
    ind.style.opacity = '1';
    ind.style.width = `${w}px`;
    ind.style.transform = `translateX(${left}px)`;
  }, [activeTab, shownTabs]);

  useLayoutEffect(() => {
    if (!open) return;
    syncIndicator();
  }, [open, syncIndicator, width]);

  useEffect(() => {
    if (!open) return;
    const strip = tabsRef.current;
    if (!strip || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(syncIndicator);
    ro.observe(strip);
    return () => ro.disconnect();
  }, [open, syncIndicator]);

  /** Faz 6: sekme şeridi klavyeyle gezinilebilir (↑↓←→ / Home / End). */
  const onTabKeyDown = useCallback(
    (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
      const next = nextTabIndex(e.key, index, shownTabs.length);
      if (next < 0) return;
      e.preventDefault();
      setTab(shownTabs[next]);
      tabBtnRefs.current[next]?.focus();
    },
    [setTab, shownTabs],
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
    <aside
      className="right-dock"
      style={{ width }}
      aria-label={t('dock.title')}
      data-tab={activeTab}
    >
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
          <span className="dock-tab-indicator" aria-hidden="true" ref={indicatorRef} />
          {shownTabs.map((id, i) => (
            <button
              key={id}
              role="tab"
              id={`dock-tab-${id}`}
              aria-selected={activeTab === id}
              aria-controls="dock-content"
              tabIndex={activeTab === id ? 0 : -1}
              className={`dock-tab${activeTab === id ? ' active' : ''}`}
              onClick={() => setTab(id)}
              onKeyDown={(e) => onTabKeyDown(e, i)}
              title={t(DOCK_TAB_META[id].labelKey)}
              aria-label={t(DOCK_TAB_META[id].labelKey)}
              ref={(el) => {
                tabBtnRefs.current[i] = el;
              }}
            >
              <span className="dock-tab-label">{t(DOCK_TAB_META[id].shortKey)}</span>
            </button>
          ))}
        </div>
        <div className="dock-head-actions">
          {activeTab === 'changes' ? (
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
        aria-labelledby={`dock-tab-${activeTab}`}
      >
        {shownTabs.length === 0 ? (
          // Tüm sekmeler Ayarlar'dan gizlendi: boş panel yerine yönlendirme.
          <div className="dock-pane">
            <div className="ctx-empty">
              <Icon name="panel" size="lg" />
              <p>{t('dock.allHidden')}</p>
              <span>{t('dock.allHiddenHint')}</span>
              {onOpenSettings ? (
                <button className="mini-btn" onClick={onOpenSettings}>
                  {t('dock.openSettings')}
                </button>
              ) : null}
            </div>
          </div>
        ) : null}
        {isMounted('artifacts') && (
          <DockPane tab="artifacts" active={activeTab === 'artifacts'}>
            <ArtifactsPane
              onOpenChanges={() => setTab('changes')}
              onRestoreSnapshot={onRestoreSnapshot}
            />
          </DockPane>
        )}
        {isMounted('changes') && (
          <DockPane tab="changes" active={activeTab === 'changes'}>
            <GitPanel confirm={confirm} active={activeTab === 'changes'} />
          </DockPane>
        )}
        {isMounted('browser') && (
          <DockPane tab="browser" active={activeTab === 'browser'}>
            <BrowserPane />
          </DockPane>
        )}
        {isMounted('terminal') && (
          <DockPane tab="terminal" active={activeTab === 'terminal'}>
            <TerminalPane />
          </DockPane>
        )}
        {isMounted('context') && (
          <DockPane tab="context" active={activeTab === 'context'}>
            <ContextPanel active={activeTab === 'context'} />
          </DockPane>
        )}
        {isMounted('team') && (
          <DockPane tab="team" active={activeTab === 'team'}>
            <TeamPane onOpenSettings={onOpenSettings} />
          </DockPane>
        )}
        {isMounted('acp') && (
          <DockPane tab="acp" active={activeTab === 'acp'}>
            <AcpPane onOpenSettings={onOpenSettings} />
          </DockPane>
        )}
        {isMounted('overview') && (
          <DockPane tab="overview" active={activeTab === 'overview'}>
            <OverviewPanel />
          </DockPane>
        )}
        {isMounted('history') && (
          <DockPane tab="history" active={activeTab === 'history'}>
            <SessionHistoryPanel
              onOpenSessionInScope={onOpenSessionInScope}
              onSessionSelected={onSessionSelected}
            />
          </DockPane>
        )}
      </div>
    </aside>
  );
}
