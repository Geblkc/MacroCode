import { memo } from 'react';
import { useT } from '../../lib/i18n';
import { shortId, type SnapshotRef } from '../../lib/turns';
import { Icon } from '../icons';

interface Props {
  /** Son oluşturulan snapshot (gerçek araç çıktısından ayrıştırılmış). */
  snapshot?: SnapshotRef | null;
  /** Bekleyen yama sayısı (>0 ise "onay bekliyor" durumu gösterilir). */
  pendingPatches?: number;
  onUndo?: () => void;
  onInspect?: () => void;
  /** Snapshot'ı geri yükle (mevcut onay akışından geçer). */
  onRestore?: () => void;
}

/**
 * Checkpoint şeridi — `design/UI.html` `.checkpoint`.
 *
 * İki gerçek durum:
 * 1. **Snapshot var** → "Değişiklik kaydedildi · snapshot #id · geri alınabilir"
 *    (`create_snapshot` aracının gerçek çıktısından).
 * 2. **Bekleyen yama var** → "Değişiklik onay bekliyor · N yama".
 *
 * Snapshot yoksa ve bekleyen yama yoksa hiçbir şey çizilmez (sahte durum yok).
 */
function CheckpointBar({ snapshot, pendingPatches = 0, onUndo, onInspect, onRestore }: Props) {
  const t = useT();

  if (!snapshot && pendingPatches === 0) return null;

  const isPending = !snapshot && pendingPatches > 0;

  return (
    <div className={`checkpoint${isPending ? ' checkpoint-pending' : ''}`}>
      <div className="checkpoint-left">
        <span className="checkpoint-dot" aria-hidden="true">
          <Icon name={isPending ? 'clock' : 'check'} size="sm" />
        </span>
        <div>
          <b>{isPending ? t('checkpoint.pending') : t('checkpoint.title')}</b>
          <span>
            {isPending
              ? t('checkpoint.pendingDetail', { count: pendingPatches })
              : t('checkpoint.detail', { id: shortId(snapshot!.id) })}
          </span>
        </div>
      </div>
      <div className="checkpoint-actions">
        {!isPending && onRestore ? (
          <button type="button" className="ghost-btn accent" onClick={onRestore}>
            {t('snapshot.restore')}
          </button>
        ) : null}
        {!isPending && onUndo ? (
          <button type="button" className="ghost-btn" onClick={onUndo}>
            {t('checkpoint.undo')}
          </button>
        ) : null}
        {onInspect ? (
          <button type="button" className="ghost-btn" onClick={onInspect}>
            {t('checkpoint.inspect')}
          </button>
        ) : null}
      </div>
    </div>
  );
}

export default memo(CheckpointBar);
