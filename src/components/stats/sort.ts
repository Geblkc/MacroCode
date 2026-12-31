export type SortDir = 'asc' | 'desc';

export interface SortState<K extends string> {
  key: K;
  dir: SortDir;
}

/** Aynı başlığa tıklama yönü çevirir; yeni başlık azalan başlar. */
export function toggleSort<K extends string>(sort: SortState<K>, key: K): SortState<K> {
  if (sort.key === key) return { key, dir: sort.dir === 'asc' ? 'desc' : 'asc' };
  return { key, dir: 'desc' };
}
