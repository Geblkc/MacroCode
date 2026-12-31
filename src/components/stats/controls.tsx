import type { CSSProperties, ReactNode } from 'react';
import { Icon } from '../icons';
import type { SortState } from './sort';

interface SortableThProps<K extends string> {
  label: string;
  sortKey: K;
  sort: SortState<K>;
  onSort: (key: K) => void;
  numeric?: boolean;
}

/** Sıralanabilir sütun başlığı — `aria-sort` th üzerinde, tetikleyici buton. */
export function SortableTh<K extends string>({
  label,
  sortKey,
  sort,
  onSort,
  numeric,
}: SortableThProps<K>) {
  const active = sort.key === sortKey;
  const ariaSort = active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none';
  return (
    <th scope="col" className={numeric ? 'num' : undefined} aria-sort={ariaSort}>
      <button
        type="button"
        className={`stats-sort-btn${active ? ' is-active' : ''}`}
        onClick={() => onSort(sortKey)}
      >
        {label}
        <Icon name={active && sort.dir === 'asc' ? 'chevron-up' : 'chevron-down'} size="sm" />
      </button>
    </th>
  );
}

interface ShareCellProps {
  value: string;
  /** Toplama oranı (0–1); çubuk genişliği olarak çizilir. */
  share: number;
  /** Ek ipucu (ör. tam değer). */
  title?: string;
}

/** Sayısal hücre + çok düşük kontrastlı pay çubuğu. */
export function ShareCell({ value, share, title }: ShareCellProps) {
  const clamped = Math.max(0, Math.min(1, share));
  return (
    <td className="num stats-bar-cell" title={title}>
      <span
        className="stats-row-bar"
        style={{ '--w': `${clamped * 100}%` } as CSSProperties}
        aria-hidden="true"
      />
      <span className="stats-cell-val">{value}</span>
    </td>
  );
}

interface SectionSearchProps {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  ariaLabel: string;
}

/** Bölüm başlığındaki küçük satır arama alanı. */
export function SectionSearch({ value, onChange, placeholder, ariaLabel }: SectionSearchProps) {
  return (
    <label className="stats-search">
      <Icon name="search" size="sm" />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={ariaLabel}
      />
    </label>
  );
}

/** Bölüm başlığı: h3 + (isteğe bağlı) arama. */
export function SectionHead({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="stats-section-head">
      <h3>{title}</h3>
      {children}
    </div>
  );
}
