/**
 * Oturum geçmişi — sağ dock'ta sekme olarak yaşar (eski modal yerine).
 *
 * Tüm oturumları (aktif + arşiv) listeler, arşivden geri yükler veya
 * arşivdeki oturumu kalıcı olarak siler.
 *
 * Modal değildir: odak tuzağı ve arka plan karartması yoktur. Kapanma
 * davranışı dock'a aittir (sekme değişimi / kapat butonu). Geri yüklemede
 * panel AÇIK kalır — kullanıcı listede gezinmeye devam edebilir.
 */
import { useMemo, useState } from 'react';
import { useT, type TranslationKey } from '../lib/i18n';
import { getModel } from '../lib/providers';
import { showToast } from '../lib/toast';
import { isSessionArchived, useSessionStore } from '../store/session';
import { sessionMessageCountOf, sessionPreviewOf } from '../lib/sessionArchive';
import { useSettingsStore } from '../store/settings';
import { useWorkspaceStore } from '../store/workspace';
import { scopeKey, scopeOfSession } from '../lib/workspaceScope';
import type { AgentMode, Session } from '../types';
import ConfirmDialog from './ConfirmDialog';
import { Icon, type IconName } from './icons';

type HistoryFilter = 'all' | 'active' | 'archived';
type ScopeFilter = 'all' | 'current' | 'other';

const FILTERS: Array<{ id: HistoryFilter; labelKey: TranslationKey }> = [
  { id: 'all', labelKey: 'sessionHistory.filter.all' },
  { id: 'active', labelKey: 'sessionHistory.filter.active' },
  { id: 'archived', labelKey: 'sessionHistory.filter.archived' },
];

const SCOPE_FILTERS: Array<{ id: ScopeFilter; labelKey: TranslationKey }> = [
  { id: 'all', labelKey: 'sessionHistory.scopeFilter.all' },
  { id: 'current', labelKey: 'sessionHistory.scopeFilter.current' },
  { id: 'other', labelKey: 'sessionHistory.scopeFilter.other' },
];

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

/**
 * Satır önizlemesi: ilk kullanıcı mesajının düz metin, kısa hâli.
 * Faz 11: arşiv stub'ında gövde yoktur → özet tablosundan saklanan
 * `preview` alanı okunur (tam gövde yüklenmeden aranabilir).
 */
function previewOf(session: Session): string {
  return sessionPreviewOf(session);
}

/**
 * Kapsam süzgeci — "diğerleri" seçilince başka klasörlerin sohbetleri görünür
 * ve buradan elle taşınabilir ya da klasörü değiştirilerek açılabilir.
 */
function inScopeOf(session: Session, wsRoot: string): boolean {
  return scopeKey(scopeOfSession(session)) === scopeKey(wsRoot);
}

interface Props {
  /**
   * Kapsam dışı bir sohbeti **kendi klasörüne geçerek** açar (App köprüsü).
   *
   * Kapsam kararı gereği Sidebar yalnız açık klasörün sohbetlerini gösterir;
   * bu köprü "gizlenen sohbet kaybolmasın" kaçış kapısını tamamlar: kullanıcı
   * geçmişten bir sohbeti seçtiğinde uygulama o sohbetin klasörüne geçer.
   * `false` dönerse (klasör yok / çalışan iş var) panel uyarı gösterir.
   */
  onOpenSessionInScope?: (sessionId: string) => Promise<boolean>;
  /**
   * Bir oturum açıldıktan sonra çağrılır (kapsam içi veya kapsam geçişiyle).
   * App görünümü sohbete çevirir: Agent Manager ekranındayken geçmişten
   * oturum seçmek hiçbir şey değiştirmemiş gibi görünüyordu.
   */
  onSessionSelected?: (sessionId: string) => void;
}

export default function SessionHistoryPanel({
  onOpenSessionInScope,
  onSessionSelected,
}: Props = {}) {
  const t = useT();
  const sessions = useSessionStore((s) => s.sessions);
  const activeId = useSessionStore((s) => s.activeSessionId);
  const currentModel = useSettingsStore((s) => s.currentModel);
  const customModels = useSettingsStore((s) => s.customModels);

  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<HistoryFilter>('all');
  const [scopeFilter, setScopeFilter] = useState<ScopeFilter>('all');
  const [pendingPurgeId, setPendingPurgeId] = useState<string | null>(null);
  const wsRoot = useWorkspaceStore((s) => s.root);

  const rows = useMemo(() => {
    const q = query.trim().toLocaleLowerCase('tr');
    const key = scopeKey(wsRoot);
    return (
      sessions
        .filter((s) => {
          if (filter === 'active') return !isSessionArchived(s);
          if (filter === 'archived') return isSessionArchived(s);
          return true;
        })
        // Kapsam süzgeci — kaçış kapısı: "diğerleri" seçilince eski sohbetler
        // görünür ve buradan elle taşınabilir (karar 1a).
        .filter((s) => {
          if (scopeFilter === 'all') return true;
          const same = scopeKey(scopeOfSession(s)) === key;
          return scopeFilter === 'current' ? same : !same;
        })
        .filter(
          (s) =>
            !q ||
            s.name.toLocaleLowerCase('tr').includes(q) ||
            previewOf(s).toLocaleLowerCase('tr').includes(q),
        )
        .sort((a, b) => b.updatedAt - a.updatedAt)
    );
  }, [sessions, filter, scopeFilter, query, wsRoot]);

  const pendingPurge = sessions.find((s) => s.id === pendingPurgeId) ?? null;

  const doRestore = (session: Session) => {
    // Kapsam dışı sohbet: önce o sohbetin klasörüne geçilir, sonra açılır.
    // Aksi halde sohbet açılır ama çalıştırma kapıları (Adım 7) reddederdi.
    if (!inScopeOf(session, wsRoot)) {
      void openInScope(session);
      return;
    }
    const store = useSessionStore.getState();
    if (isSessionArchived(session)) {
      // Faz 11: gövde DB'den asenkron yüklenir; başarısızsa arşivde kalır.
      void store.restoreSession(session.id).then((ok) => {
        if (!ok) {
          showToast(t('sessionHistory.restoreFailed'), 'err');
          return;
        }
        onSessionSelected?.(session.id);
        showToast(t('sessionHistory.restoreToast'), 'ok');
      });
      return;
    }
    store.setActiveSession(session.id);
    onSessionSelected?.(session.id);
    showToast(t('sessionHistory.restoreToast'), 'ok');
    // Panel açık kalır: kullanıcı listede gezinmeye devam edebilir.
  };

  /**
   * Kapsam dışı sohbeti kendi klasörüne geçerek açar (**kaçış kapısı**).
   *
   * Klasör artık yoksa veya çalışan bir iş varsa geçiş yapılmaz; kullanıcıya
   * sebep söylenir ve "bu klasöre taşı" aksiyonu önerilir (veri gizlenmez).
   */
  const openInScope = async (session: Session) => {
    if (!onOpenSessionInScope) {
      showToast(t('sessionHistory.openScopeUnavailable'), 'info');
      return;
    }
    const ok = await onOpenSessionInScope(session.id);
    if (!ok) {
      showToast(t('sessionHistory.openScopeFailed'), 'err');
      return;
    }
    const store = useSessionStore.getState();
    // Arşivsiz hedef köprüde zaten aktifleştirildi; arşivli olan geri yüklemeyle açılır.
    if (isSessionArchived(session)) {
      const restored = await store.restoreSession(session.id);
      if (!restored) {
        showToast(t('sessionHistory.restoreFailed'), 'err');
        return;
      }
    }
    onSessionSelected?.(session.id);
    showToast(t('sessionHistory.openScopeToast'), 'ok');
  };

  const doPurge = () => {
    if (!pendingPurge) return;
    useSessionStore.getState().purgeSession(pendingPurge.id);
    setPendingPurgeId(null);
    showToast(t('sessionHistory.purgedToast'), 'ok');
  };

  /** Karar 1a: sohbeti açık klasörün kapsamına elle taşır. */
  const doMove = (session: Session) => {
    if (scopeKey(scopeOfSession(session)) === scopeKey(wsRoot)) {
      showToast(t('sessionHistory.movedNoop'), 'info');
      return;
    }
    useSessionStore.getState().setSessionWorkspace(session.id, wsRoot);
    showToast(t('sessionHistory.movedToast'), 'ok');
  };

  return (
    <div className="sh-panel">
      <div className="history-toolbar sh-toolbar">
        <label className="history-search">
          <Icon name="search" size="sm" />
          <input
            className="input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setQuery('');
            }}
            placeholder={t('sessionHistory.search')}
            aria-label={t('sessionHistory.searchAria')}
            spellCheck={false}
            autoComplete="off"
          />
        </label>
        <div className="history-filters" role="group" aria-label={t('sessionHistory.title')}>
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              className={`btn btn-sm${filter === f.id ? ' active' : ''}`}
              aria-pressed={filter === f.id}
              onClick={() => setFilter(f.id)}
            >
              {t(f.labelKey)}
            </button>
          ))}
        </div>
        {/* Kaçış kapısı: kapsam süzgeci — "diğerleri"nde eski sohbetler taşınır. */}
        <div
          className="history-filters"
          role="group"
          aria-label={t('sessionHistory.scopeFilterAria')}
        >
          {SCOPE_FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              className={`btn btn-sm${scopeFilter === f.id ? ' active' : ''}`}
              aria-pressed={scopeFilter === f.id}
              onClick={() => setScopeFilter(f.id)}
            >
              {t(f.labelKey)}
            </button>
          ))}
        </div>
        <span className="history-count">{t('sessionHistory.count', { count: rows.length })}</span>
      </div>
      <div className="sh-scroll">
        {rows.length === 0 ? (
          <p className="history-empty">
            {sessions.length === 0 ? t('sessionHistory.empty') : t('sessionHistory.noMatch')}
          </p>
        ) : (
          rows.map((s) => {
            const archived = isSessionArchived(s);
            const mode = s.agentMode ?? 'build';
            const modelId = s.model || currentModel;
            const modelLabel = getModel(modelId, customModels)?.name ?? modelId;
            const modeLabel = t(MODE_LABEL_KEY[mode]);
            const inScope = scopeKey(scopeOfSession(s)) === scopeKey(wsRoot);
            return (
              <div
                key={s.id}
                className={`history-row${archived ? ' archived' : ''}${
                  s.id === activeId && !archived ? ' current' : ''
                }`}
              >
                <div className="history-main">
                  <div className="history-name-row">
                    <span className="history-name" title={s.name}>
                      {s.name}
                    </span>
                    {s.id === activeId && !archived ? (
                      <span className="history-tag current">{t('sessionHistory.active')}</span>
                    ) : null}
                    {archived ? (
                      <span className="history-tag archived">{t('sessionHistory.archived')}</span>
                    ) : null}
                    <span className={`history-tag scope${inScope ? ' in' : ' out'}`}>
                      {inScope
                        ? t('sessionHistory.scopeCurrent')
                        : scopeOfSession(s) || t('scope.chip.general')}
                    </span>
                  </div>
                  <div className="history-preview">
                    {previewOf(s) || t('sessionHistory.previewEmpty')}
                  </div>
                  <div className="history-meta">
                    <span>{new Date(s.updatedAt).toLocaleString()}</span>
                    <span aria-hidden="true">·</span>
                    <span>{t('sessionHistory.messages', { count: sessionMessageCountOf(s) })}</span>
                    <span aria-hidden="true">·</span>
                    <span
                      className={`smode smode-${mode}`}
                      title={modeLabel}
                      aria-label={modeLabel}
                    >
                      <Icon name={MODE_ICON[mode]} size="sm" />
                    </span>
                    <span className="history-model" title={modelId}>
                      {modelLabel}
                    </span>
                  </div>
                </div>
                <div className="history-actions">
                  {!inScope ? (
                    <>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => void openInScope(s)}
                        title={t('sessionHistory.openScopeAria', { name: s.name })}
                        aria-label={t('sessionHistory.openScopeAria', { name: s.name })}
                      >
                        <Icon name="chevron-right" size="sm" />
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => doMove(s)}
                        title={t('sessionHistory.moveHereAria', { name: s.name })}
                        aria-label={t('sessionHistory.moveHereAria', { name: s.name })}
                      >
                        <Icon name="folder" size="sm" />
                      </button>
                    </>
                  ) : null}
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => doRestore(s)}
                    title={t('sessionHistory.restoreAria', { name: s.name })}
                    aria-label={t('sessionHistory.restoreAria', { name: s.name })}
                  >
                    <Icon name="refresh" size="sm" />
                  </button>
                  {archived ? (
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost btn-danger"
                      onClick={() => setPendingPurgeId(s.id)}
                      title={t('sessionHistory.purgeAria', { name: s.name })}
                      aria-label={t('sessionHistory.purgeAria', { name: s.name })}
                    >
                      <Icon name="trash" size="sm" />
                    </button>
                  ) : null}
                </div>
              </div>
            );
          })
        )}
      </div>

      <ConfirmDialog
        open={pendingPurge !== null}
        title={t('sessionHistory.purgeTitle')}
        message={t('sessionHistory.purgeMessage', { name: pendingPurge?.name ?? '' })}
        confirmLabel={t('sessionHistory.purgeOk')}
        cancelLabel={t('common.cancel')}
        danger
        initialFocus="cancel"
        onConfirm={doPurge}
        onCancel={() => setPendingPurgeId(null)}
      />
    </div>
  );
}
