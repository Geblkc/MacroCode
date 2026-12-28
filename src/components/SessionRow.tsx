/**
 * Sidebar oturum satırı — **yalnız isim** + hover'da `⋯` eylem menüsü.
 *
 * Önceki satır model/mode/saat/mesaj sayısı ve üç ayrı aksiyon düğmesi
 * taşıyordu; kullanıcı isteğiyle tek satıra indirildi. Bütün eylemler `⋯`
 * menüsünde (yeniden adlandır · arşivle · kalıcı sil) toplanır.
 *
 * Yeniden adlandırma menüyü kapatmaz: satır yerinde input'a döner ve menü
 * `⋯` düğmesinin önceki dikdörtgenine sabit kalır (kullanıcı bu akışta
 * menüyü yeniden açmak zorunda kalmaz).
 */
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { useT } from '../lib/i18n';
import { showToast } from '../lib/toast';
import { Icon } from './icons';
import RowMenu, { type RowMenuItem } from './RowMenu';

export interface SessionRowSession {
  id: string;
  name: string;
}

interface Props {
  session: SessionRowSession;
  active: boolean;
  /** Oturumda akış/ajan çalışıyor (yeşil nabız noktası). */
  running: boolean;
  /** Bekleyen onay sayısı; > 0 ise sarı nabız noktası (çalışandan öncelikli). */
  pendingCount: number;
  onSelect: () => void;
  onRename: (name: string) => void;
  onArchive: () => void;
  onPurge: () => void;
}

function SessionRow({
  session,
  active,
  running,
  pendingCount,
  onSelect,
  onRename,
  onArchive,
  onPurge,
}: Props) {
  const t = useT();
  const awaiting = pendingCount > 0;
  const state = awaiting ? 'awaiting' : running ? 'running' : null;
  const stateLabel = awaiting
    ? t('sidebar.session.pendingAria', { name: session.name, count: pendingCount })
    : running
      ? t('sidebar.session.runningAria', { name: session.name })
      : undefined;
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(session.name);
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  // Escape → iptal sonrası input kapanırken tetiklenen blur commit yapmasın.
  const skipBlurRef = useRef(false);

  useEffect(() => {
    if (!editing) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [editing]);

  const startRename = useCallback(() => {
    skipBlurRef.current = false;
    setValue(session.name);
    setEditing(true);
  }, [session.name]);

  const commit = useCallback(() => {
    const clean = value.trim();
    if (clean && clean !== session.name) {
      onRename(clean);
    } else if (!clean) {
      // Boş ad store'da yok sayılır; kullanıcıya neden değişmediğini söyle.
      showToast(t('sidebar.renameEmpty'), 'info');
    }
    setEditing(false);
  }, [value, session.name, onRename, t]);

  const cancel = useCallback(() => {
    skipBlurRef.current = true;
    setEditing(false);
  }, []);

  const menuLabel = t('sidebar.rowMenuAria', { name: session.name });
  const items: RowMenuItem[] = [
    { id: 'rename', label: t('sidebar.renameSession'), icon: 'pencil', onSelect: startRename },
    { id: 'archive', label: t('sidebar.archiveSession'), icon: 'archive', onSelect: onArchive },
    {
      id: 'purge',
      label: t('sidebar.purgeSession'),
      icon: 'trash',
      danger: true,
      onSelect: onPurge,
    },
  ];

  return (
    <div
      className={`session-item${active ? ' active' : ''}${editing ? ' editing' : ''}${state ? ` ${state}` : ''}`}
      data-state={state ?? undefined}
      title={stateLabel ?? session.name}
    >
      {editing ? (
        <input
          ref={inputRef}
          className="session-rename"
          value={value}
          maxLength={60}
          title={t('sidebar.renameKeys')}
          aria-label={t('sidebar.renameAria', { name: session.name })}
          spellCheck={false}
          autoComplete="off"
          onClick={(e) => e.stopPropagation()}
          onChange={(e) => setValue(e.target.value)}
          onBlur={() => {
            if (skipBlurRef.current) {
              skipBlurRef.current = false;
              return;
            }
            commit();
          }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') {
              e.preventDefault();
              commit();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              cancel();
            }
          }}
        />
      ) : (
        <button
          type="button"
          className="session-main"
          aria-current={active ? 'true' : undefined}
          onClick={onSelect}
          onKeyDown={(e) => {
            if (e.key === 'F2') {
              e.preventDefault();
              startRename();
            }
          }}
          onDoubleClick={startRename}
        >
          <span
            className={`session-dot${active && !state ? ' on' : ''}${state ? ` ${state}` : ''}`}
            role={state ? 'img' : undefined}
            aria-label={stateLabel}
            aria-hidden={state ? undefined : true}
            title={stateLabel}
          />
          <span className="session-name">{session.name}</span>
        </button>
      )}
      <button
        type="button"
        className="icon-btn session-more"
        aria-haspopup="menu"
        aria-expanded={anchor !== null}
        aria-label={menuLabel}
        title={menuLabel}
        onClick={(e) => {
          e.stopPropagation();
          setAnchor(e.currentTarget.getBoundingClientRect());
        }}
      >
        <Icon name="more-horizontal" size="sm" />
      </button>
      <RowMenu
        anchor={anchor}
        items={items}
        ariaLabel={menuLabel}
        onClose={() => setAnchor(null)}
      />
    </div>
  );
}

// App her streaming deltasında yeniden render olsa da satır memo'lu kalır.
export default memo(SessionRow);
