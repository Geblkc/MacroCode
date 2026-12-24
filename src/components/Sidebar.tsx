import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSessionStore } from '../store/session';
import { useSessionSummaries } from '../store/sessionSummaries';
import { useSettingsStore, clampSidebarWidth, SIDEBAR_MIN, SIDEBAR_MAX } from '../store/settings';
import { useWorkspaceStore } from '../store/workspace';
import { useT } from '../lib/i18n';
import { activeSessionsOfProject, projectLabel } from '../lib/sidebarRows';
import { Icon } from './icons';
import RowMenu, { type RowMenuItem } from './RowMenu';
import SessionRow from './SessionRow';

interface Props {
  onOpenSettings: () => void;
  onOpenStats: () => void;
  onOpenHistory: () => void;
  onClear: () => void;
  onExportJson: () => void;
  onImportFile: (file: File) => void;
  /** Silme (arşivleme) onayı App kökündeki genel ConfirmDialog'dan sorulur. */
  onRequestDelete: (id: string, name: string) => void;
  /** Kalıcı silme isteği — boş oturumda App onay sormadan siler. */
  onRequestPurge: (id: string, name: string) => void;
  /**
   * Kullanıcı listeden bir oturum seçti.
   *
   * Sidebar aktif oturumu kendisi değiştirir (`setActiveSession`); bu geri
   * çağrı App'in görünümü sohbete çevirmesi için vardır: kullanıcı Agent
   * Manager ekranındayken Sidebar'dan oturum seçtiğinde hiçbir şey
   * değişmemiş gibi görünüyordu ("oturumlar değişmiyor").
   */
  onSessionSelected?: (id: string) => void;
  /**
   * `/root` komutunun tek yolu: boş argüman klasör diyaloğu açar, `'1'..'5'`
   * son klasörlerden birine geçer, `'off'` workspace'i kaldırır.
   *
   * Sidebar'ın proje satırı bu köprüyü Titlebar ile **birebir aynı** şekilde
   * kullanır: yol doğrulama ve "çalışan iş varken kapsam değişmez" kilidi
   * (karar 3) tek yoldan uygulanır, Sidebar kendi başına `setWorkspace`
   * çağırmaz. Kimlik sabit olmalı (memo'lu Sidebar'ın prop'u).
   */
  onRootCommand?: (arg: string) => void;
}

const store = useSessionStore.getState;

function Sidebar({
  onOpenSettings,
  onOpenStats,
  onOpenHistory,
  onClear,
  onExportJson,
  onImportFile,
  onRequestDelete,
  onRequestPurge,
  onSessionSelected,
  onRootCommand,
}: Props) {
  const t = useT();
  const sessions = useSessionSummaries();
  const activeId = useSessionStore((s) => s.activeSessionId);
  const sidebarWidth = useSettingsStore((s) => s.sidebarWidth);
  const collapsed = useSettingsStore((s) => s.sidebarCollapsed);
  const setSidebarWidth = useSettingsStore((s) => s.setSidebarWidth);
  const setSidebarCollapsed = useSettingsStore((s) => s.setSidebarCollapsed);
  const wsRoot = useWorkspaceStore((s) => s.root);
  const wsLabel = useWorkspaceStore((s) => s.label);
  const wsRecent = useWorkspaceStore((s) => s.recent);
  const fileRef = useRef<HTMLInputElement>(null);
  const resizeRef = useRef<{ startX: number; startW: number } | null>(null);

  // Liste açık/kapalı: proje satırındaki ok sürer. Açık başlar —
  // kullanıcı oturumlarına bir tık uzakta olmasın.
  const [listOpen, setListOpen] = useState(true);
  const [menuAnchor, setMenuAnchor] = useState<DOMRect | null>(null);

  /**
   * **Kapsam kararı:** liste yalnız açık projenin **aktif** oturumlarıdır.
   *
   * Arşivli satırlar gizlenir (veri korunur; Oturum geçmişinden geri yüklenir
   * veya kalıcı silinir). Başka klasörün sohbeti sızmaz. Ekranda açık oturum
   * kapsam dışından geldiyse `pinnedId` ile listede kalır — yoksa chat
   * gövdesinde açık ama listede olmayan bir sohbet olurdu.
   *
   * Hesaplama saf `sidebarRows` modülünde (ayrı test edilir); burada yalnız
   * özetlerden (SessionSummary) türetilir, tam `Session` nesnesine abone
   * olunmaz (Faz 2 kuralı: streaming satırları listeyi yeniden hesaplamasın).
   */
  const rows = useMemo(
    () => activeSessionsOfProject(sessions, wsRoot, activeId),
    [sessions, wsRoot, activeId],
  );

  const shownLabel = projectLabel(wsLabel, wsRoot) || t('scope.chip.general');

  /**
   * Proje menüsü — Titlebar'daki workspace menüsünün aynı eylem kümesi.
   * `RowMenu` sabit konumlanır: Sidebar'ın kaydırdığı listede kırpılmaz.
   */
  const projectItems: RowMenuItem[] = [];
  if (onRootCommand) {
    projectItems.push({
      id: 'pick',
      label: t('workspace.pick'),
      icon: 'folder',
      onSelect: () => onRootCommand(''),
    });
    wsRecent.forEach((entry, i) => {
      projectItems.push({
        id: `recent-${entry.root}`,
        label: entry.label,
        icon: 'clock',
        onSelect: () => onRootCommand(String(i + 1)),
      });
    });
    if (wsRoot) {
      projectItems.push({
        id: 'off',
        label: t('workspace.remove'),
        icon: 'x',
        danger: true,
        onSelect: () => onRootCommand('off'),
      });
    }
  }

  const selectSession = useCallback(
    (id: string) => {
      store().setActiveSession(id);
      onSessionSelected?.(id);
    },
    [onSessionSelected],
  );

  // Sidebar genişliği CSS değişkenine yazılır.
  useEffect(() => {
    document.documentElement.style.setProperty('--sidebar-w', `${sidebarWidth}px`);
  }, [sidebarWidth]);

  // Sürükleme ile yeniden boyutlandırma.
  const onResizeDown = useCallback(
    (e: React.PointerEvent) => {
      e.preventDefault();
      resizeRef.current = { startX: e.clientX, startW: sidebarWidth };
      const onMove = (ev: PointerEvent) => {
        const ref = resizeRef.current;
        if (!ref) return;
        setSidebarWidth(clampSidebarWidth(ref.startW + (ev.clientX - ref.startX)));
      };
      const onUp = () => {
        resizeRef.current = null;
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    },
    [sidebarWidth, setSidebarWidth],
  );

  // Klavyeyle yeniden boyutlandırma (separator odaklanabilir).
  const onResizeKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      const step = e.shiftKey ? 40 : 10;
      let next: number | null = null;
      if (e.key === 'ArrowRight') next = sidebarWidth + step;
      else if (e.key === 'ArrowLeft') next = sidebarWidth - step;
      else if (e.key === 'Home') next = SIDEBAR_MIN;
      else if (e.key === 'End') next = SIDEBAR_MAX;
      if (next === null) return;
      e.preventDefault();
      setSidebarWidth(clampSidebarWidth(next));
    },
    [sidebarWidth, setSidebarWidth],
  );

  return (
    <aside
      className={`sidebar${collapsed ? ' collapsed' : ''}`}
      aria-label={t('sidebar.ariaLabel')}
    >
      <div className="side-head">
        <button
          className="side-new-task"
          onClick={() => store().createSession()}
          title={t('sidebar.newSession')}
          aria-label={t('sidebar.newSession')}
        >
          <Icon name="plus" size="sm" />
          <span className="new-task-label">{t('sidebar.newSession')}</span>
          <kbd className="side-kbd">{t('sidebar.newSessionKbd')}</kbd>
        </button>
      </div>

      {/* Proje satırı: adına tıkla → proje menüsü · ok → oturum listesini aç/kapa */}
      <div className="side-project" data-scope={wsRoot ? 'root' : 'general'}>
        <button
          type="button"
          className="side-project-name"
          aria-haspopup="menu"
          aria-expanded={menuAnchor !== null}
          title={
            wsRoot ? t('scope.chip.title', { label: shownLabel }) : t('scope.chip.generalTitle')
          }
          disabled={!onRootCommand}
          onClick={(e) => {
            e.stopPropagation();
            setMenuAnchor(e.currentTarget.getBoundingClientRect());
          }}
        >
          <Icon name="folder" size="sm" />
          <span className="side-project-label">{shownLabel}</span>
        </button>
        <button
          type="button"
          className={`side-project-toggle${listOpen ? ' open' : ''}`}
          aria-expanded={listOpen}
          // Hedef ancak liste açıkken DOM'da: kapalıyken `aria-controls` boş yere işaret etmesin.
          aria-controls={listOpen ? 'side-sessions' : undefined}
          aria-label={listOpen ? t('sidebar.collapseList') : t('sidebar.expandList')}
          title={listOpen ? t('sidebar.collapseList') : t('sidebar.expandList')}
          onClick={() => setListOpen((v) => !v)}
        >
          <Icon name="chevron-right" size="sm" />
        </button>
        <RowMenu
          anchor={menuAnchor}
          items={projectItems}
          ariaLabel={t('titlebar.workspaceMenu')}
          onClose={() => setMenuAnchor(null)}
        />
      </div>

      {listOpen ? (
        <div className="side-list" id="side-sessions">
          {rows.length === 0 ? (
            <div className="sidebar-empty">
              {wsRoot ? t('sidebar.emptyScope') : t('sidebar.empty')}
            </div>
          ) : (
            rows.map((s) => (
              <SessionRow
                key={s.id}
                session={s}
                active={s.id === activeId}
                onSelect={() => selectSession(s.id)}
                onRename={(name) => store().renameSession(s.id, name)}
                onArchive={() => onRequestDelete(s.id, s.name)}
                onPurge={() => onRequestPurge(s.id, s.name)}
              />
            ))
          )}
        </div>
      ) : null}

      <div className="side-foot">
        <button
          className="icon-btn"
          onClick={onOpenStats}
          title={t('sidebar.stats')}
          aria-label={t('sidebar.stats')}
        >
          <Icon name="bar-chart" size="sm" />
        </button>
        <button
          className="icon-btn"
          onClick={onOpenHistory}
          title={t('sidebar.history')}
          aria-label={t('sidebar.history')}
        >
          <Icon name="clock" size="sm" />
        </button>
        <button
          className="icon-btn"
          onClick={onClear}
          title={t('sidebar.clearView')}
          aria-label={t('sidebar.clearView')}
        >
          <Icon name="eraser" size="sm" />
        </button>
        <button
          className="icon-btn"
          onClick={onExportJson}
          title={t('sidebar.exportJson')}
          aria-label={t('sidebar.exportJsonAria')}
        >
          <Icon name="download" size="sm" />
        </button>
        <button
          className="icon-btn"
          onClick={() => fileRef.current?.click()}
          title={t('sidebar.importJson')}
          aria-label={t('sidebar.importJsonAria')}
        >
          <Icon name="upload" size="sm" />
        </button>
        <button
          className="icon-btn"
          onClick={onOpenSettings}
          title={t('sidebar.settings')}
          aria-label={t('sidebar.settings')}
        >
          <Icon name="settings" size="sm" />
        </button>
        <button
          className="icon-btn side-collapse-btn"
          onClick={() => setSidebarCollapsed(!collapsed)}
          title={collapsed ? t('sidebar.expand') : t('sidebar.collapse')}
          aria-label={t('sidebar.collapseAria')}
        >
          <Icon name="panel" size="sm" />
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".json,application/json"
          hidden
          aria-label={t('sidebar.pickBackup')}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) onImportFile(file);
          }}
        />
      </div>

      <div
        className="side-resize"
        role="separator"
        tabIndex={0}
        aria-orientation="vertical"
        aria-label={t('sidebar.resize')}
        aria-valuemin={SIDEBAR_MIN}
        aria-valuemax={SIDEBAR_MAX}
        aria-valuenow={sidebarWidth}
        onPointerDown={onResizeDown}
        onKeyDown={onResizeKeyDown}
      />
    </aside>
  );
}

// Faz 2: App her streaming deltasında yeniden render olsa da Sidebar'ın
// prop'ları (stabil callback'ler) ve özet listesi değişmedikçe atlanır.
export default memo(Sidebar);
