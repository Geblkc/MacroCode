/**
 * Sidebar **workspace grup başlığı** — Faz 5.
 *
 * Sidebar artık yalnız açık klasörü değil **aktif tüm workspace'leri** gruplar
 * hâlinde listeler (`lib/sidebarRows.ts → groupSessionsByWorkspace`). Bu
 * bileşen bir grubun başlığını çizer; altındaki oturum satırları `Sidebar`'da
 * kalır (böylece `SessionRow` memo'su ve satır eylemleri tek yerde durur).
 *
 * Başlıktaki eylemler:
 *  - ad/klasör ikonu → o kapsama **sessiz geçiş** (`onActivate`),
 *  - `+` → **o kapsamda** yeni oturum (`onNewSession`),
 *  - `⋯` → grup menüsü (yeni oturum · açık kapsamdaysa "Workspace'i kaldır"),
 *  - ok → grubu aç/kapa (`onToggle`).
 *
 * Çalışma göstergesi: grupta akış/ajan sürüyorsa nokta (`hasRunning`),
 * bekleyen onay varsa sayaç (`pendingApprovals`).
 *
 * **Prop'lar ilkel değerlerdir** (nesne değil): `Sidebar` her render'ında yeni
 * nesne üretse bile `memo` karşılaştırması ucuz kalır ve bileşen gereksiz
 * yere yeniden çizilmez.
 */
import { memo, useCallback, useState } from 'react';
import { useT } from '../lib/i18n';
import { Icon } from './icons';
import RowMenu, { type RowMenuItem } from './RowMenu';

interface Props {
  /** Kapsam anahtarı (`scopeKey`) — aç/kapa durumunun anahtarı. Genel kova `''`. */
  groupKey: string;
  /** Kanonik orijinal kök (`switchWorkspace` bunu kullanır). Genel kova `''`. */
  root: string;
  /** Görünen ad; genel kovada `''` gelir → i18n "genel" etiketi gösterilir. */
  label: string;
  active: boolean;
  hasRunning: boolean;
  pendingApprovals: number;
  open: boolean;
  onToggle: (key: string) => void;
  onActivate: (root: string, active: boolean) => void;
  onNewSession: (root: string) => void;
  /** "Workspace'i kaldır" — açık kapsam gerçek bir klasörse menüde görünür. */
  onRemoveActive?: (root: string) => void;
}

function WorkspaceGroupRow({
  groupKey,
  root,
  label,
  active,
  hasRunning,
  pendingApprovals,
  open,
  onToggle,
  onActivate,
  onNewSession,
  onRemoveActive,
}: Props) {
  const t = useT();
  const [anchor, setAnchor] = useState<DOMRect | null>(null);

  const isGeneral = root === '';
  const shown = label || t('scope.chip.general');

  const items: RowMenuItem[] = [
    {
      id: 'new',
      label: t('sidebar.newSession'),
      icon: 'plus',
      onSelect: () => onNewSession(root),
    },
  ];
  // "Workspace'i kaldır" yalnız açık kapsamda ve gerçek bir klasörde anlamlı.
  if (active && !isGeneral && onRemoveActive) {
    items.push({
      id: 'remove',
      label: t('workspace.remove'),
      icon: 'x',
      danger: true,
      onSelect: () => onRemoveActive(root),
    });
  }

  const toggle = useCallback(() => onToggle(groupKey), [onToggle, groupKey]);

  const addAria = t('sidebar.group.addAria', { label: shown });
  const menuAria = t('sidebar.group.menuAria', { label: shown });
  const collapseAria = t('sidebar.group.collapseAria', { label: shown });
  const expandAria = t('sidebar.group.expandAria', { label: shown });
  const runningAria = t('sidebar.group.runningAria', { label: shown });
  const pendingAria = t('sidebar.group.pendingAria', { label: shown, count: pendingApprovals });

  return (
    <div className={`side-group-head${active ? ' active' : ''}`}>
      <button
        type="button"
        className={`side-group-caret${open ? ' open' : ''}`}
        aria-expanded={open}
        aria-label={open ? collapseAria : expandAria}
        title={open ? collapseAria : expandAria}
        onClick={toggle}
      >
        <Icon name="chevron-right" size="sm" />
      </button>

      <button
        type="button"
        className="side-group-name"
        aria-current={active ? 'true' : undefined}
        title={
          isGeneral ? t('scope.chip.generalTitle') : t('sidebar.group.switchAria', { label: shown })
        }
        onClick={() => onActivate(root, active)}
      >
        <Icon name={isGeneral ? 'message' : 'folder'} size="sm" />
        <span className="side-group-label">{shown}</span>
        {hasRunning ? (
          <span
            className="side-group-dot"
            role="img"
            aria-label={runningAria}
            title={runningAria}
          />
        ) : null}
        {pendingApprovals > 0 ? (
          <span className="side-group-badge" title={pendingAria} aria-label={pendingAria}>
            {pendingApprovals}
          </span>
        ) : null}
      </button>

      <button
        type="button"
        className="icon-btn side-group-add"
        aria-label={addAria}
        title={addAria}
        onClick={(e) => {
          e.stopPropagation();
          onNewSession(root);
        }}
      >
        <Icon name="plus" size="sm" />
      </button>

      <button
        type="button"
        className="icon-btn side-group-more"
        aria-haspopup="menu"
        aria-expanded={anchor !== null}
        aria-label={menuAria}
        title={menuAria}
        onClick={(e) => {
          e.stopPropagation();
          setAnchor(e.currentTarget.getBoundingClientRect());
        }}
      >
        <Icon name="more-horizontal" size="sm" />
      </button>

      <RowMenu anchor={anchor} items={items} ariaLabel={menuAria} onClose={() => setAnchor(null)} />
    </div>
  );
}

export default memo(WorkspaceGroupRow);
