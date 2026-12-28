import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSessionStore } from '../store/session';
import { useSessionSummaries } from '../store/sessionSummaries';
import { useSettingsStore, clampSidebarWidth, SIDEBAR_MIN, SIDEBAR_MAX } from '../store/settings';
import { useWorkspaceStore } from '../store/workspace';
import { useT } from '../lib/i18n';
import { buildGroupActivityMaps, groupSessionsByWorkspace, projectLabel } from '../lib/sidebarRows';
import { scopeKey as scopeKeyOf } from '../lib/workspaceScope';
import { useAgentActivityStore } from '../store/agentActivity';
import { Icon } from './icons';
import RowMenu, { type RowMenuItem } from './RowMenu';
import SessionRow from './SessionRow';
import WorkspaceGroupRow from './WorkspaceGroupRow';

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
  /**
   * Faz 4 — sessiz kapsam geçişi (Sidebar workspace grup başlığı için).
   * Kilit yoktur: koşan turlar kendi kökünü taşır (`runRootForSession`).
   * `''` = genel kova (workspace kaldırılır).
   */
  onSwitchWorkspace?: (root: string) => void | Promise<boolean>;
  /**
   * Faz 4 — **o kapsamda** yeni oturum açar (grup başlığındaki `+`).
   * Kapsam `undefined` ise açık kapsamda açılır.
   */
  onNewSessionIn?: (scope?: string) => void | Promise<boolean>;
  /**
   * Faz 4 — oturumu **kendi kapsamına geçerek** açar.
   * Verilmezse eski davranış (yalnız `setActiveSession`) korunur.
   */
  onOpenSession?: (id: string) => void | Promise<boolean>;
  /**
   * Faz 5 — oturum kimliği → bekleyen onay listesi. Grup başlığındaki onay
   * sayacı bundan türetilir. Kimlik yalnız onay değişiminde değişir
   * (streaming deltasında değil) — memo'lu Sidebar bozulmaz.
   */
  pendingBySession?: Record<string, readonly unknown[]>;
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
  onSwitchWorkspace,
  onNewSessionIn,
  onOpenSession,
  pendingBySession,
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
   * Faz 5 — grup aç/kapa. **Kapalı** kümeler tutulur (varsayılan açık):
   * yeni gelen bir workspace grubu kendiliğinden açık görünür.
   */
  const [closedGroups, setClosedGroups] = useState<Record<string, true>>({});
  const toggleGroup = useCallback((key: string) => {
    setClosedGroups((prev) => {
      const next = { ...prev };
      if (next[key]) delete next[key];
      else next[key] = true;
      return next;
    });
  }, []);

  /**
   * Faz 5 (denetim düzeltmesi): grup eylemleri `useCallback` ile sabitlenir.
   * Aksi halde her Sidebar render'ında yeni closure → `memo`'lu
   * `WorkspaceGroupRow` prop'ları değişir → memo anlamsız kalırdı.
   * Callback'ler grubu **parametre** alır (satır başına closure yok).
   */
  const activateGroup = useCallback(
    (root: string, active: boolean) => {
      // Sessiz kapsam geçişi (kilit yok): koşan turlar kendi kökünü taşır.
      // Zaten açık kapsama tıklamak bir şey yapmaz (vurgu zaten orada).
      if (active) return;
      if (onSwitchWorkspace) void onSwitchWorkspace(root);
      else if (onRootCommand && root !== '') void onRootCommand(root);
    },
    [onSwitchWorkspace, onRootCommand],
  );

  const newSessionInGroup = useCallback(
    (root: string) => {
      if (onNewSessionIn) void onNewSessionIn(root);
      else store().createSession();
    },
    [onNewSessionIn],
  );

  const removeActiveGroup = useCallback(
    (root: string) => {
      if (!onRootCommand) return;
      if (root === '') return;
      onRootCommand('off');
    },
    [onRootCommand],
  );

  /**
   * Faz 5 — Sidebar artık **aktif tüm workspace'leri** gruplar hâlinde
   * listeler (`groupSessionsByWorkspace`). Gruplama saf `sidebarRows`
   * modülünde (ayrı test edilir); burada yalnız özetlerden
   * (`SessionSummary`) türetilir, tam `Session` nesnesine abone olunmaz
   * (Faz 2 kuralı: streaming satırları listeyi yeniden hesaplamasın).
   */
  /** Aynı daraltma akış için: yalnız "akan oturumlar" kümesi (dize) seçilir. */
  const streamingIds = useSessionStore((s) =>
    Object.keys(s.streamingSessions)
      .filter((id) => s.streamingSessions[id])
      .sort()
      .join('|'),
  );
  const streaming = useMemo(() => {
    const out: Record<string, true> = {};
    for (const id of streamingIds ? streamingIds.split('|') : []) out[id] = true;
    return out;
  }, [streamingIds]);
  /**
   * Performans (Faz 5 denetimi): `activities` nesnesi her ajan **aşamasında**
   * yeni kimlikle kopyalanır → Sidebar'ı aşama başına render ettirirdi.
   * Bize yalnız "hangi oturumlar çalışıyor" kümesi gerek; anahtarların
   * birleşik dizesi seçilir (Object.is ile karşılaştırılır → yalnız küme
   * değişince render). Aynı daraltma `streaming` için de geçerli: o da
   * tur başı/sonu bir kez değişir.
   */
  const activityKeyList = useAgentActivityStore((s) => Object.keys(s.activities).sort().join('|'));
  const activities = useMemo(() => {
    const out: Record<string, true> = {};
    for (const id of activityKeyList ? activityKeyList.split('|') : []) out[id] = true;
    return out;
  }, [activityKeyList]);

  /** Kapsam etiketleri: `recent` + açık kapsamın etiketi (varsa). */
  const labelsByScope = useMemo(() => {
    const out: Record<string, string> = {};
    for (const e of wsRecent) out[scopeKeyOf(e.root)] = e.label;
    if (wsRoot) out[scopeKeyOf(wsRoot)] = wsLabel || projectLabel(undefined, wsRoot);
    return out;
  }, [wsRecent, wsRoot, wsLabel]);

  /**
   * Oturum başına çalışma/onay haritaları: hem grup başlığı hem oturum satırı
   * aynı kaynaktan beslenir (tek hesap, iki görünüm).
   */
  const activityMaps = useMemo(
    () => buildGroupActivityMaps(streaming, activities, pendingBySession),
    [streaming, activities, pendingBySession],
  );
  const groups = useMemo(() => {
    return groupSessionsByWorkspace(sessions, {
      activeScope: wsRoot,
      labelsByScope,
      running: activityMaps.running,
      pending: activityMaps.pending,
    });
  }, [sessions, wsRoot, labelsByScope, activityMaps]);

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

  /**
   * Faz 4: oturum açma artık `onOpenSession` köprüsünden geçer — oturumun
   * kendi kapsamı açık kapsamdan farklıysa sessizce o köke geçilir
   * (`openSessionAnywhere`). Köprü verilmezse eski davranış korunur.
   */
  const selectSession = useCallback(
    (id: string) => {
      if (onOpenSession) {
        void Promise.resolve(onOpenSession(id)).then((ok) => {
          if (ok !== false) onSessionSelected?.(id);
        });
        return;
      }
      store().setActiveSession(id);
      onSessionSelected?.(id);
    },
    [onOpenSession, onSessionSelected],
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
          onClick={() => {
            // Faz 4: köprü varsa açık kapsamda (kapsam yoksa genel kovada)
            // açar ve görünümü sohbete çevirir.
            if (onNewSessionIn) void onNewSessionIn();
            else store().createSession();
          }}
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
          {/* Faz 5: açık kapsam artık kendi grubunun başlığında vurgulu;
              burası "yeni klasör seç" girişi (aktif etiket ipucunda). */}
          <span className="side-project-label">{t('workspace.pick')}</span>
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
          {groups.length === 0 ? (
            <div className="sidebar-empty">{t('sidebar.empty')}</div>
          ) : (
            groups.map((g) => {
              const open = !closedGroups[g.key];
              const isGeneral = g.root === '';
              return (
                <div
                  // `g.key` genel kovada `''` — geçerli bir React anahtarıdır;
                  // sentetik önek (`'__general__'`) gerçek bir kapsamla
                  // çakışma riski taşıdığı için kullanılmaz.
                  key={g.key}
                  className="side-group"
                  data-scope={isGeneral ? 'general' : 'root'}
                >
                  <WorkspaceGroupRow
                    groupKey={g.key}
                    root={g.root}
                    label={g.label}
                    active={g.active}
                    hasRunning={g.hasRunning}
                    pendingApprovals={g.pendingApprovals}
                    open={open}
                    onToggle={toggleGroup}
                    onActivate={activateGroup}
                    onNewSession={newSessionInGroup}
                    // `onRootCommand` yoksa menüde "Workspace'i kaldır" hiç
                    // görünmesin (etkin ama boş tıklama tuzağı olmasın).
                    onRemoveActive={onRootCommand ? removeActiveGroup : undefined}
                  />
                  {open ? (
                    g.sessions.length === 0 ? (
                      <div className="side-group-empty">
                        {isGeneral ? t('sidebar.empty') : t('sidebar.emptyScope')}
                      </div>
                    ) : (
                      g.sessions.map((s) => (
                        <SessionRow
                          key={s.id}
                          session={s}
                          active={s.id === activeId}
                          running={activityMaps.running[s.id] === true}
                          pendingCount={activityMaps.pending[s.id] ?? 0}
                          onSelect={() => selectSession(s.id)}
                          onRename={(name) => store().renameSession(s.id, name)}
                          onArchive={() => onRequestDelete(s.id, s.name)}
                          onPurge={() => onRequestPurge(s.id, s.name)}
                        />
                      ))
                    )
                  ) : null}
                </div>
              );
            })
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
