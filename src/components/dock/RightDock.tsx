import { useCallback } from 'react';
import { useT } from '../../lib/i18n';
import { useDockStore, type DockTab } from '../../store/dock';
import { useGitStore } from '../../store/git';
import { useWorkspaceStore } from '../../store/workspace';
import { Icon } from '../icons';
import GitPanel from '../git/GitPanel';
import type { GitConfirmFn } from '../git/types';
import ContextPanel from '../context/ContextPanel';

interface Props {
  confirm: GitConfirmFn;
}

const TABS: Array<{ id: DockTab; labelKey: 'dock.tab.git' | 'dock.tab.context' }> = [
  { id: 'git', labelKey: 'dock.tab.git' },
  { id: 'context', labelKey: 'dock.tab.context' },
];

/**
 * Sağ dock — Git ve Bağlam sekmelerini aynı panel/genişlikte barındırır.
 * Yeniden boyutlandırma ve kapatma burada; sekme içerikleri kendi
 * bileşenlerinde kalır.
 */
export default function RightDock({ confirm }: Props) {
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
        <div className="dock-tabs" role="tablist" aria-label={t('dock.title')}>
          {TABS.map((item) => (
            <button
              key={item.id}
              role="tab"
              aria-selected={tab === item.id}
              className={`dock-tab${tab === item.id ? ' active' : ''}`}
              onClick={() => setTab(item.id)}
            >
              <Icon name={item.id === 'git' ? 'branch' : 'bar-chart'} size="sm" />
              {t(item.labelKey)}
            </button>
          ))}
        </div>
        <div className="dock-head-actions">
          {tab === 'git' ? (
            <button
              className="icon-btn"
              title={t('common.refresh')}
              onClick={() => void refreshGit(root)}
              disabled={gitLoading}
            >
              <Icon name="refresh" size="sm" />
            </button>
          ) : null}
          <button className="icon-btn" title={t('common.close')} onClick={() => setOpen(false)}>
            <Icon name="x" size="sm" />
          </button>
        </div>
      </div>

      <div className="dock-content">
        {tab === 'git' ? <GitPanel confirm={confirm} /> : <ContextPanel />}
      </div>
    </aside>
  );
}
