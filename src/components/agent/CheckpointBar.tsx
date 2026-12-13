import { memo } from 'react';
import { useT } from '../../lib/i18n';
import { Icon } from '../icons';

interface Props {
  /** Bekleyen yama sayısı. 0 ise şerit çizilmez. */
  pendingPatches: number;
  onInspect?: () => void;
}

/**
 * Bekleyen yama şeridi — `design/UI.html` `.checkpoint`.
 *
 * Yalnız **gerçek** onay kuyruğundan beslenir: onay bekleyen
 * `propose_patch`/`edit_file` çağrısı varsa "Değişiklik onay bekliyor" satırı
 * çizilir. Hiçbir durum uydurulmaz.
 *
 * **Snapshot şeridi kaldırıldı** (kullanıcı isteği): sohbet ilerledikçe her
 * asistan turunun altında "snapshot #id · geri alınabilir" ibaresi kalıcı
 * duruyordu. Snapshot geri yükleme artık yalnız `/restore <id>` komutuyla
 * (ve istenirse Snapshot'lar penceresi / Artifacts paneliyle) yapılır.
 */
function CheckpointBar({ pendingPatches, onInspect }: Props) {
  const t = useT();

  if (pendingPatches <= 0) return null;

  return (
    <div className="checkpoint checkpoint-pending">
      <div className="checkpoint-left">
        <span className="checkpoint-dot" aria-hidden="true">
          <Icon name="clock" size="sm" />
        </span>
        <div>
          <b>{t('checkpoint.pending')}</b>
          <span>{t('checkpoint.pendingDetail', { count: pendingPatches })}</span>
        </div>
      </div>
      <div className="checkpoint-actions">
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
