/**
 * Satır menüsü — bir tetikleyici düğmenin yanında açılan küçük eylem listesi.
 *
 * Neden `position: fixed` + backdrop: menü Sidebar'ın kaydırılan listesinden
 * (`.side-list`, `overflow-y: auto`) doğar; `absolute` olsaydı kapsayıcının
 * taşma kırpmasına takılır, listenin alt satırlarında menü görünmez olurdu.
 * Backdrop menünün dışına (herhangi bir yere) tıklamayı yakalar ve aynı anda
 * arkadaki satırların tıklamasını da yutar.
 *
 * Klavye: açılışta ilk madde odaklanır, `↑↓ Home End` gezinir (ortak
 * `nextTabIndex` kuralı), `Esc` kapatır — kapanınca odak tetikleyiciye
 * döner (çağıran `onClose` içinde `anchor`ı sıfırlar, odak `⋯` düğmesinde
 * kalır: menü düğmenin DOM komşusu olduğu için tarayıcı odağı düşürmez).
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { nextTabIndex } from '../lib/tabNav';
import { Icon, type IconName } from './icons';

export interface RowMenuItem {
  id: string;
  label: string;
  icon?: IconName;
  danger?: boolean;
  onSelect: () => void;
}

interface Props {
  /** Tetikleyici düğmenin ekran dikdörtgeni; `null` → menü kapalı. */
  anchor: DOMRect | null;
  items: RowMenuItem[];
  /** `role=menu` için erişilebilir ad (madde metinleri dışında bağlam). */
  ariaLabel: string;
  onClose: () => void;
}

export default function RowMenu({ anchor, items, ariaLabel, onClose }: Props) {
  const menuRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  // Konum: önce tetikleyicinin altı/sol hizası; menü viewport'a taşarsa
  // ölçülen boyuta göre geri çekilir (sağa/alta yaslama + yukarı açma).
  useLayoutEffect(() => {
    if (!anchor) return;
    const el = menuRef.current;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const rect = el?.getBoundingClientRect();
    const w = rect?.width ?? 0;
    const h = rect?.height ?? 0;

    let left = anchor.left;
    if (w > 0 && left + w > vw - 8) left = Math.max(8, anchor.right - w);
    let top = anchor.bottom + 4;
    if (h > 0 && top + h > vh - 8) top = Math.max(8, anchor.top - h - 4);

    setPos({ top, left });
  }, [anchor]);

  // Açılışta ilk madde odaklanır; kapanınca odak tetikleyiciye geri döner.
  useEffect(() => {
    if (!anchor) return;
    // Açan öğe (⋯ düğmesi) hâlâ DOM'da; menü kapanınca odak oraya dönmeli,
    // yoksa klavye kullanıcısı belge başına düşer.
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    itemRefs.current[0]?.focus();
    return () => {
      if (opener && document.contains(opener)) opener.focus();
    };
  }, [anchor]);

  // Dışına tıklama (backdrop) kapatır; Esc de kapatır (preventDefault:
  // üstteki odak tuzağı/dialog Esc'i ayrıca işlemesin).
  useEffect(() => {
    if (!anchor) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [anchor, onClose]);

  // Panel kaydırılınca / pencere değişince menü tetikleyicisinden kopar → kapat.
  useEffect(() => {
    if (!anchor) return;
    const close = () => onClose();
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => {
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [anchor, onClose]);

  if (!anchor || items.length === 0) return null;

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const idx = itemRefs.current.findIndex((el) => el === document.activeElement);
    const next = nextTabIndex(e.key, idx, items.length);
    if (next < 0) return;
    e.preventDefault();
    itemRefs.current[next]?.focus();
  };

  return (
    <>
      <div
        className="row-menu-backdrop"
        onMouseDown={(e) => {
          // Backdrop tıklaması satırdaki seçimi tetiklemesin.
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }}
      />
      <div
        ref={menuRef}
        className="row-menu"
        role="menu"
        aria-label={ariaLabel}
        aria-orientation="vertical"
        style={{ top: pos?.top ?? anchor.bottom + 4, left: pos?.left ?? anchor.left }}
        onKeyDown={onKeyDown}
      >
        {items.map((item, i) => (
          <button
            key={item.id}
            ref={(el) => {
              itemRefs.current[i] = el;
            }}
            type="button"
            role="menuitem"
            className={`row-menu-item${item.danger ? ' danger' : ''}`}
            onClick={() => {
              onClose();
              item.onSelect();
            }}
          >
            {item.icon ? <Icon name={item.icon} size="sm" /> : null}
            <span className="row-menu-label">{item.label}</span>
          </button>
        ))}
      </div>
    </>
  );
}
