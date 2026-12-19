import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { PROVIDER_DEFS } from '../lib/providers';
import type { Model, Provider } from '../types';
import { useT } from '../lib/i18n';
import { Icon, type IconName } from './icons';
import ProviderLogo from './ProviderLogo';

interface Props {
  /** Panel açık mı (kontrollü — tetikleyici tüketiciye ait). */
  open: boolean;
  /** Panel kapanma isteği (backdrop / Esc / seçim sonrası). */
  onClose: () => void;
  /** Gösterilecek modeller — tüketici görünürluğu önceden süzer (disabled, anahtar vb.). */
  models: Model[];
  /** Anahtarı olmayan sağlıclar ("anahtar ekle" satırları). */
  locked?: Provider[];
  /** Aktif seçili model (vurgu + aria-selected). */
  activeModel?: string;
  /** Model seçildi (panel hemen kapanır). */
  onSelect: (m: Model) => void;
  /** Boş seçim satırı (ör. "aktif modeli kullan"). */
  clear?: { label: string; onSelect: () => void };
  /** Listede olmayan seçili değer satırı (bilinmeyen/özel model). */
  extra?: { id: string; label: string; onSelect: () => void };
  /** "anahtar ekle" satırı → ayarları aç (yoksa satır gösterilmez). */
  onOpenSettings?: () => void;
  /**
   * Konum: `viewport` titlebar sabiti (varsayılan), `field` alan içi aşağı,
   * `composer` ekran altındaki giriş kutusundan yukarı açılır.
   */
  anchor?: 'viewport' | 'field' | 'composer';
}

const CAP_ICONS: {
  key: 'tools' | 'vision' | 'reasoning';
  icon: IconName;
  labelKey: 'titlebar.capTools' | 'titlebar.capVision' | 'titlebar.capReasoning';
}[] = [
  { key: 'tools', icon: 'wrench', labelKey: 'titlebar.capTools' },
  { key: 'vision', icon: 'eye', labelKey: 'titlebar.capVision' },
  { key: 'reasoning', icon: 'spark', labelKey: 'titlebar.capReasoning' },
];

/**
 * Faz 7: model açılır listesinin ORTAK paneli (eski Titlebar dropdown'ı).
 *
 * Arama + sağlayıcı gruplama + yetenek rozetleri + "anahtar ekle" satırı +
 * klavye gezinimi (oklar / Home / End / Enter / Esc) tek yerde yaşar.
 * Tetikleyici tüketicinin (Titlebar pill'i veya form alanı); panel her yerde
 * aynı davranışı verir. `models` listesini tüketici süzer (ör. anahtarı
 * olmayan sağlayıcı, devre dışı model).
 */
export default function ModelDropdown({
  open,
  onClose,
  models,
  locked,
  activeModel,
  onSelect,
  clear,
  extra,
  onOpenSettings,
  anchor = 'viewport',
}: Props) {
  const t = useT();
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = q
      ? models.filter(
          (m) =>
            m.id.toLowerCase().includes(q) ||
            m.name.toLowerCase().includes(q) ||
            (m.family ?? '').toLowerCase().includes(q),
        )
      : models;
    const map = new Map<string, Model[]>();
    for (const m of filtered) {
      const list = map.get(m.provider) ?? [];
      list.push(m);
      map.set(m.provider, list);
    }
    return [...map.entries()];
  }, [models, query]);

  // Düz liste (klavye gezinmesi için).
  const flat = useMemo(() => groups.flatMap(([, ms]) => ms), [groups]);
  // Satır-indeks haritası: render'da flat.indexOf O(n²) olmasın (büyük kataloglar).
  const flatIndex = useMemo(() => new Map(flat.map((m, i) => [m, i] as const)), [flat]);
  const cursorSafe = Math.min(cursor, Math.max(0, flat.length - 1));
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');

  // Bilinmeyen değer satırı: listede yoksa görünür (tekrar satırı önlenir).
  const extraVisible = extra && !models.some((m) => m.id === extra.id) ? extra : null;

  // Panel açılınca arama kutusuna odaklan; kapanınca sıfırla.
  useEffect(() => {
    if (open) searchRef.current?.focus();
    else {
      setQuery('');
      setCursor(0);
    }
  }, [open]);

  // İmleç görünür olduğunda YALNIZ liste kapsayıcısını kaydır
  // (scrollIntoView arka plandaki terminali de kaydırıyordu).
  useEffect(() => {
    if (!open) return;
    const list = listRef.current;
    const el = list?.querySelector<HTMLElement>(`[data-idx="${cursorSafe}"]`);
    if (!list || !el) return;
    const lRect = list.getBoundingClientRect();
    const eRect = el.getBoundingClientRect();
    if (eRect.top < lRect.top) list.scrollTop -= lRect.top - eRect.top;
    else if (eRect.bottom > lRect.bottom) list.scrollTop += eRect.bottom - lRect.bottom;
  }, [cursorSafe, open]);

  if (!open) return null;

  // Klavye gezinimi panelin KENDİSİNDE (React baloncuğu): ayarlar modalındaki
  // Esc yalnız paneli kapatır (stopPropagation modalı kapatmaz) ve panel
  // dışındaki alanların ok tuşları ele geçirilmez.
  const onPanelKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setCursor((c) => Math.min(c + 1, flat.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setCursor((c) => Math.max(c - 1, 0));
    } else if (e.key === 'Home') {
      e.preventDefault();
      setCursor(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      setCursor(Math.max(0, flat.length - 1));
    } else if (e.key === 'Enter') {
      // Paneldeki butonlarda Enter'in native tıklaması devrede kalsın.
      if ((e.target as HTMLElement).closest('button')) return;
      e.preventDefault();
      const m = flat[cursorSafe];
      if (m) {
        onSelect(m);
        onClose();
      }
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      e.preventDefault();
      onClose();
    }
  };

  return (
    <>
      <div
        className="dropdown-backdrop"
        onClick={(e) => {
          // Panel bir <label> içinde render edilebilir (form alanları). Etiketin
          // varsayılan davranışı tıklamayı tetikleyici butona iletip paneli
          // yeniden açtığı için burada engellenir; aksi halde dışarı tıklama
          // paneli kapatmaz.
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }}
      />
      <div
        className={`model-dropdown${anchor === 'field' ? ' anchor-field' : ''}${
          anchor === 'composer' ? ' anchor-composer' : ''
        }`}
        role="listbox"
        aria-label={t('titlebar.modelSelect')}
        onKeyDown={onPanelKeyDown}
      >
        <div className="model-search-row">
          <Icon name="search" size="sm" />
          <input
            ref={searchRef}
            id={`${uid}-search`}
            className="model-search"
            type="text"
            role="combobox"
            aria-expanded={open}
            aria-controls={`${uid}-list`}
            aria-activedescendant={flat.length > 0 ? `${uid}-opt-${cursorSafe}` : undefined}
            placeholder={t('titlebar.searchPlaceholder')}
            value={query}
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => {
              setQuery(e.target.value);
              setCursor(0);
            }}
          />
        </div>
        <div className="model-dropdown-list" id={`${uid}-list`} ref={listRef}>
          {clear ? (
            <button
              className="model-item model-item-clear"
              onClick={() => {
                clear.onSelect();
                onClose();
              }}
            >
              <Icon name="x" size="sm" />
              {clear.label}
            </button>
          ) : null}
          {extraVisible ? (
            <button
              className="model-item model-item-extra"
              onClick={() => {
                extraVisible.onSelect();
                onClose();
              }}
            >
              <span className="mid">{extraVisible.label}</span>
            </button>
          ) : null}
          {groups.length === 0 ? (
            <div className="model-group-title">
              {query ? t('titlebar.noMatch') : t('titlebar.noVisible')}
            </div>
          ) : (
            groups.map(([p, ms]) => (
              <div key={p} className="model-group">
                <div className="model-group-title">
                  <ProviderLogo provider={p as Provider} size="sm" />
                  <span>{PROVIDER_DEFS[p as Provider]?.label ?? p}</span>
                </div>
                {ms.map((m) => {
                  const caps = m.capabilities;
                  const idx = flatIndex.get(m) ?? 0;
                  return (
                    <button
                      key={m.id}
                      id={`${uid}-opt-${idx}`}
                      role="option"
                      aria-selected={m.id === activeModel}
                      data-idx={idx}
                      className={`model-item${m.id === activeModel ? ' active' : ''}${
                        idx === cursorSafe ? ' cursor' : ''
                      }`}
                      title={m.description || m.name}
                      onMouseEnter={() => setCursor(idx)}
                      onClick={() => {
                        onSelect(m);
                        onClose();
                      }}
                    >
                      <span className="mid">{m.id}</span>
                      {caps ? (
                        <span className="cap">
                          {CAP_ICONS.map((c) => (
                            <span
                              key={c.key}
                              className={caps[c.key] ? 'on' : 'off'}
                              title={t(c.labelKey)}
                            >
                              <Icon name={c.icon} size="sm" />
                            </span>
                          ))}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            ))
          )}
          {locked && locked.length > 0 && onOpenSettings ? (
            <div className="model-group">
              <div className="model-group-title">{t('titlebar.lockedProviders')}</div>
              {locked.map((p) => (
                <button
                  key={p}
                  className="model-item model-item-lock"
                  title={t('titlebar.needKey', {
                    provider: PROVIDER_DEFS[p as Provider]?.label ?? p,
                  })}
                  onClick={() => {
                    onClose();
                    onOpenSettings();
                  }}
                >
                  <ProviderLogo provider={p as Provider} size="sm" />
                  <Icon name="key" size="sm" />
                  <span>
                    {PROVIDER_DEFS[p as Provider]?.label ?? p} — {t('titlebar.addKey')}
                  </span>
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </div>
    </>
  );
}
