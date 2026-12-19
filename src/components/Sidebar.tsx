import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isSessionArchived, useSessionStore } from '../store/session';
import {
  useSessionSummaries,
  countOutside,
  selectGeneralSummaries,
  selectSummariesInScope,
  type SessionSummary,
} from '../store/sessionSummaries';
import { useSettingsStore, clampSidebarWidth, SIDEBAR_MIN, SIDEBAR_MAX } from '../store/settings';
import { useWorkspaceStore } from '../store/workspace';
import { getModel } from '../lib/providers';
import { showToast } from '../lib/toast';
import { useT } from '../lib/i18n';
import type { TFn, TranslationKey } from '../lib/i18n';
import type { AgentMode } from '../types';
import { Icon, type IconName } from './icons';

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
}

interface Group {
  labelKey:
    | 'sidebar.group.today'
    | 'sidebar.group.yesterday'
    | 'sidebar.group.thisWeek'
    | 'sidebar.group.older'
    | 'scope.chip.general';
  items: {
    id: string;
    name: string;
    count: number;
    updatedAt: number;
    model: string;
    agentMode?: AgentMode;
  }[];
}

/** Oturumları yakınlığa göre gruplandırır. */
function groupSessions(sessions: SessionSummary[]): Group[] {
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const today = startOfToday.getTime();
  const yesterday = today - 86_400_000;
  const week = today - 6 * 86_400_000;

  const buckets: Record<string, Group['items']> = {
    'sidebar.group.today': [],
    'sidebar.group.yesterday': [],
    'sidebar.group.thisWeek': [],
    'sidebar.group.older': [],
  };
  for (const s of sessions) {
    const t = s.updatedAt || today;
    const item = {
      id: s.id,
      name: s.name,
      count: s.messageCount,
      updatedAt: t,
      model: s.model || '',
      ...(s.agentMode ? { agentMode: s.agentMode } : {}),
    };
    if (t >= today) buckets['sidebar.group.today'].push(item);
    else if (t >= yesterday) buckets['sidebar.group.yesterday'].push(item);
    else if (t >= week) buckets['sidebar.group.thisWeek'].push(item);
    else buckets['sidebar.group.older'].push(item);
  }
  return Object.entries(buckets)
    .filter(([, items]) => items.length > 0)
    .map(([labelKey, items]) => ({ labelKey: labelKey as Group['labelKey'], items }));
}

/** Oturum modu rozeti ikonları (build soluk gösterilir). */
const MODE_ICON: Record<AgentMode, IconName> = {
  build: 'wrench',
  plan: 'list-checks',
  ask: 'message',
};

const MODE_LABEL_KEY: Record<AgentMode, TranslationKey> = {
  build: 'mode.build',
  plan: 'mode.plan',
  ask: 'mode.ask',
};

/** Göreli zaman: 14:32 / dün / 3 gün önce */
function relativeTime(ts: number, t: TFn): string {
  const d = new Date(ts);
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) {
    const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  const diff = Date.now() - ts;
  const day = 86_400_000;
  if (diff < 2 * day) return t('sidebar.time.yesterday');
  if (diff < 7 * day) return t('sidebar.time.daysAgo', { count: Math.floor(diff / day) });
  return `${d.getDate()}.${d.getMonth() + 1}.${d.getFullYear()}`;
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
}: Props) {
  const t = useT();
  const sessions = useSessionSummaries();
  const activeId = useSessionStore((s) => s.activeSessionId);
  const currentModel = useSettingsStore((s) => s.currentModel);
  const customModels = useSettingsStore((s) => s.customModels);
  const sidebarWidth = useSettingsStore((s) => s.sidebarWidth);
  const collapsed = useSettingsStore((s) => s.sidebarCollapsed);
  const setSidebarWidth = useSettingsStore((s) => s.setSidebarWidth);
  const setSidebarCollapsed = useSettingsStore((s) => s.setSidebarCollapsed);
  const wsRoot = useWorkspaceStore((s) => s.root);
  const wsLabel = useWorkspaceStore((s) => s.label);
  const [query, setQuery] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const resizeRef = useRef<{ startX: number; startW: number } | null>(null);

  // Arşivlenmiş oturumlar sidebar'da gösterilmez; Oturum geçmişinde durur.
  const activeSessions = useMemo(() => sessions.filter((s) => !isSessionArchived(s)), [sessions]);

  /**
   * **Kapsam kararı (güncel):** Sidebar yalnız açık klasörün sohbetlerini
   * listeler. Klasör değişince liste o klasörün sohbetlerine döner; başka
   * klasörün oturumu gizlenir (silinmez — `db.saveSessionsToDb` tüm listeyi
   * yazmaya devam eder) ve o klasöre geri dönüldüğünde yeniden görünür.
   *
   * Kaçış kapısı korunur: "N sohbet başka klasörde" ipucu → Oturum geçmişi
   * (kapsam filtresi + "bu klasöre taşı" + klasörü değiştirerek açma).
   *
   * Klasörsüz (genel kova) oturumlar ayrı **"Genel"** grubu olarak her zaman
   * listelenir: hiçbir klasöre damgalı olmadıkları için açık klasörden
   * gizlenmeleri onları erişilemez kılıyordu (yalnız pinli aktif görünüyordu).
   */
  const scopedSessions = useMemo(
    () => selectSummariesInScope(activeSessions, wsRoot, activeId),
    [activeSessions, wsRoot, activeId],
  );

  /**
   * Klasörsüz oturumlar — klasör açıkken ayrı grup; klasör yokken zaten scoped kümede.
   *
   * `scopedSessions` aktif oturumu **sabitlediği** için (pinnedId) klasörsüz
   * bir oturum aktifken hem scoped hem genel listede görünüyordu: aynı sohbet
   * iki satır olarak listeleniyor, biri seçili görünüyordu. Sabitlenmiş kimlik
   * genel gruptan düşürülür → her oturum tek satır.
   */
  const generalSessions = useMemo(() => {
    if (!wsRoot) return [];
    // Kapsam listesinde zaten görünen kimlikler (aktif oturum sabitlemesi
    // dahil) "Genel" grubunda tekrar etmez → her sohbet tek satır.
    const shown = new Set(scopedSessions.map((s) => s.id));
    return selectGeneralSummaries(activeSessions, shown);
  }, [activeSessions, wsRoot, scopedSessions]);

  /** Karar 1a (korunur): kapsam dışındaki sohbetler yalnız ipucuyla bildirilir. */
  const outsideCount = useMemo(
    () => countOutside(activeSessions, wsRoot),
    [activeSessions, wsRoot],
  );

  // ── Faz 3: satır içi yeniden adlandırma (çift tık veya kalem butonu) ──
  const [editingId, setEditingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const renameRef = useRef<HTMLInputElement>(null);
  // Escape → iptal edilip input kapanınca blur tetiklenirse commit yapılmasın diye bayrak.
  const skipBlurRef = useRef(false);

  const startRename = useCallback((id: string, name: string) => {
    // Önceki iptalden kalan bayrak sızmasın: bir sonraki blur yutulmamalı.
    skipBlurRef.current = false;
    setEditingId(id);
    setRenameValue(name);
  }, []);

  const commitRename = useCallback(() => {
    if (editingId) {
      if (renameValue.trim()) {
        store().renameSession(editingId, renameValue);
      } else {
        // Boş ad store'da yok sayılıyor; kullanıcıya neden değişmediğini söyle.
        showToast(t('sidebar.renameEmpty'), 'info');
      }
    }
    setEditingId(null);
  }, [editingId, renameValue, t]);

  const cancelRename = useCallback(() => {
    skipBlurRef.current = true;
    setEditingId(null);
  }, []);

  // Yeniden adlandırmaya geçince input'a odaklan + adın tamamını seç.
  useEffect(() => {
    if (!editingId) return;
    renameRef.current?.focus();
    renameRef.current?.select();
  }, [editingId]);

  // Global F2: satır odaklı olmasa da aktif oturumu yeniden adlandır.
  // Metin alanlarında F2 tarayıcıya kalsın (imleç/geri alma davranışı).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'F2' || e.defaultPrevented || editingId) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea, [contenteditable="true"]')) return;
      const active =
        scopedSessions.find((s) => s.id === activeId) ??
        generalSessions.find((s) => s.id === activeId);
      if (!active) return;
      e.preventDefault();
      startRename(active.id, active.name);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeId, scopedSessions, generalSessions, editingId, startRename]);

  const matchesQuery = useCallback(
    (s: SessionSummary) => {
      const q = query.trim().toLocaleLowerCase('tr');
      if (!q) return true;
      // Ad + model adı/id/sağlayıcı birlikte aranır (ad-only sürprizi yok).
      const m = getModel(s.model || currentModel, customModels);
      const hay =
        `${s.name} ${s.model ?? ''} ${m?.name ?? ''} ${m?.provider ?? ''}`.toLocaleLowerCase('tr');
      return hay.includes(q);
    },
    [query, currentModel, customModels],
  );

  const filtered = useMemo(() => {
    if (!query.trim()) return scopedSessions;
    return scopedSessions.filter(matchesQuery);
  }, [scopedSessions, query, matchesQuery]);

  const generalFiltered = useMemo(() => {
    if (!query.trim()) return generalSessions;
    return generalSessions.filter(matchesQuery);
  }, [generalSessions, query, matchesQuery]);

  const groups = useMemo(() => {
    const folderGroups = groupSessions(filtered);
    if (generalFiltered.length === 0) return folderGroups;
    // "Genel" grubu tarih gruplarından sonra, listenin sonunda durur.
    return [
      ...folderGroups,
      {
        labelKey: 'scope.chip.general' as Group['labelKey'],
        items: generalFiltered.map((s) => ({
          id: s.id,
          name: s.name,
          count: s.messageCount,
          updatedAt: s.updatedAt,
          model: s.model || '',
          ...(s.agentMode ? { agentMode: s.agentMode } : {}),
        })),
      },
    ];
  }, [filtered, generalFiltered]);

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
        <div className="side-search">
          <Icon name="search" size="sm" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setQuery('');
            }}
            placeholder={t('sidebar.searchPlaceholder')}
            aria-label={t('sidebar.searchAria')}
            spellCheck={false}
            autoComplete="off"
          />
        </div>
      </div>

      {/* Kapsam çipi: sohbetlerin hangi klasöre bağlı olduğunu gösterir. */}
      <div className="side-scope" data-scope={wsRoot ? 'root' : 'general'}>
        <span
          className="side-scope-chip"
          title={
            wsRoot
              ? t('scope.chip.title', { label: wsLabel || wsRoot })
              : t('scope.chip.generalTitle')
          }
        >
          <Icon name="folder" size="sm" />
          <span className="side-scope-label">
            {wsRoot ? wsLabel || wsRoot : t('scope.chip.general')}
          </span>
        </span>
        {outsideCount > 0 ? (
          <button
            type="button"
            className="side-scope-other"
            title={t('scope.otherHintTitle')}
            aria-label={t('scope.otherHintTitle')}
            onClick={onOpenHistory}
          >
            {t('scope.otherHint', { count: outsideCount })}
          </button>
        ) : null}
      </div>

      <div className="side-list">
        {groups.length === 0 && (
          <div className="sidebar-empty">
            {scopedSessions.length === 0 && generalSessions.length === 0
              ? wsRoot
                ? t('sidebar.emptyScope')
                : t('sidebar.empty')
              : t('sidebar.noMatch')}
          </div>
        )}
        {groups.map((g) => (
          <div key={g.labelKey}>
            <div className="group-head">
              <span>{t(g.labelKey)}</span>
              <span className="group-count">{g.items.length}</span>
            </div>
            {g.items.map((s) => {
              const active = s.id === activeId;
              const editing = editingId === s.id;
              return (
                <div
                  key={s.id}
                  className={`session-item${active ? ' active' : ''}${editing ? ' editing' : ''}`}
                  title={s.name}
                >
                  {editing ? (
                    <>
                      <span className={`session-dot${active ? ' on' : ''}`} aria-hidden="true" />
                      <span className="session-body">
                        <input
                          ref={renameRef}
                          className="session-rename"
                          value={renameValue}
                          maxLength={60}
                          title={t('sidebar.renameKeys')}
                          aria-label={t('sidebar.renameAria', { name: s.name })}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => setRenameValue(e.target.value)}
                          onBlur={() => {
                            if (skipBlurRef.current) {
                              skipBlurRef.current = false;
                              return;
                            }
                            commitRename();
                          }}
                          onKeyDown={(e) => {
                            e.stopPropagation();
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              commitRename();
                            } else if (e.key === 'Escape') {
                              e.preventDefault();
                              cancelRename();
                            }
                          }}
                        />
                      </span>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="session-main"
                      aria-current={active}
                      onClick={() => {
                        store().setActiveSession(s.id);
                        onSessionSelected?.(s.id);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'F2') {
                          e.preventDefault();
                          startRename(s.id, s.name);
                        }
                      }}
                      onDoubleClick={() => startRename(s.id, s.name)}
                    >
                      <span className={`session-dot${active ? ' on' : ''}`} aria-hidden="true" />
                      <span className="session-body">
                        <span className="session-name">{s.name}</span>
                        <span className="session-meta">
                          {(() => {
                            const mode = s.agentMode ?? 'build';
                            const modelId = s.model || currentModel;
                            const model = getModel(modelId, customModels);
                            const modeLabel = t(MODE_LABEL_KEY[mode]);
                            return (
                              <>
                                <span
                                  className={`smode smode-${mode}`}
                                  title={modeLabel}
                                  aria-label={modeLabel}
                                >
                                  <Icon name={MODE_ICON[mode]} size="sm" />
                                </span>
                                <span className="smodel" title={modelId}>
                                  {model?.provider ? `${model.provider} · ` : ''}
                                  {model?.name ?? modelId}
                                </span>
                              </>
                            );
                          })()}
                        </span>
                      </span>
                      <span className="session-side">
                        <span className="session-time">{relativeTime(s.updatedAt, t)}</span>
                        <span className="session-count">
                          {t('sidebar.messageCountShort', { count: s.count })}
                        </span>
                      </span>
                    </button>
                  )}
                  <span className="session-actions">
                    <button
                      type="button"
                      className="icon-btn"
                      title={t('sidebar.renameSession')}
                      aria-label={t('sidebar.renameAria', { name: s.name })}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (!editing) startRename(s.id, s.name);
                      }}
                    >
                      <Icon name="pencil" size="sm" />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      title={t('sidebar.archiveSession')}
                      aria-label={t('sidebar.archiveSessionAria', { name: s.name })}
                      onClick={(e) => {
                        e.stopPropagation();
                        onRequestDelete(s.id, s.name);
                      }}
                    >
                      <Icon name="archive" size="sm" />
                    </button>
                    {/* Karar 1b: arşiv geri alınabilir (kenara alma), kalıcı silme yıkıcı — iki
                        aksiyon ayrı düğme. Boş oturumda onay sorulmaz (App karar verir). */}
                    <button
                      type="button"
                      className="icon-btn"
                      title={t('sidebar.purgeSession')}
                      aria-label={t('sidebar.purgeSessionAria', { name: s.name })}
                      onClick={(e) => {
                        e.stopPropagation();
                        onRequestPurge(s.id, s.name);
                      }}
                    >
                      <Icon name="trash" size="sm" />
                    </button>
                  </span>
                </div>
              );
            })}
          </div>
        ))}
      </div>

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
