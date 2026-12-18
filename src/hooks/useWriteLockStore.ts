import { useSyncExternalStore } from 'react';
import {
  getWriteLockStatuses,
  subscribeWriteLocks,
  writeLockScope,
  type WriteLockStatus,
} from '../lib/engine/writeLock';

/**
 * Faz 2 — çalışma alanı yazma kilidinin React bağlantısı.
 *
 * Kilidin kendisi saf motorda yaşar (`lib/engine/writeLock.ts`; React/store
 * bağımlılığı yok). Burada yalnızca `useSyncExternalStore` ile abone olunur;
 * böylece kilidin sahibi/bekleyenleri UI'da gösterilebilir.
 */
export function useWriteLockStatuses(): WriteLockStatus[] {
  return useSyncExternalStore(subscribeWriteLocks, getWriteLockStatuses, getWriteLockStatuses);
}

/**
 * Verilen kök için anlık kilit durumu; o kökte ya tutulan ya da bekleyen
 * bir ajan yoksa `null` döner (maliyetsiz "kilit yok" seçimi).
 */
export function useWriteLockForRoot(root: string | null | undefined): WriteLockStatus | null {
  const statuses = useWriteLockStatuses();
  const scope = writeLockScope(root);
  return statuses.find((s) => s.scope === scope) ?? null;
}

/**
 * C2 — **tüm** köklerdeki kilit durumu (oturumdan bağımsız).
 *
 * `TeamPane` yalnız aktif oturumun kökünü izler; AgentManager/Titlebar gibi
 * oturumlar arası yüzeyler "şu anda herhangi bir yerde yazma var mı"
 * sorusunu sormalıdır. Referans kararlılığı `writeLock.ts` önbelleğinden
 * gelir (değişmedikçe aynı dizi).
 */
export function useAllWriteLocks(): WriteLockStatus[] {
  return useWriteLockStatuses();
}
