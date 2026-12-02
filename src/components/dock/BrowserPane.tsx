import { useT } from '../../lib/i18n';
import { Icon } from '../icons';

/**
 * Browser sekmesi — gerçek bir tarayıcı alt ajanı **yoktur**.
 *
 * Güvenlik kararı gereği CSP `frame-src 'none'` korunur; iframe çizilmez.
 * Panel yalnız gerçek ekran görüntüsü üretildiğinde içerik gösterir. Bu
 * sürümde böyle bir kaynak olmadığı için sahte tarayıcı/URL gösterilmez —
 * dürüst boş durum çizilir.
 */
export default function BrowserPane() {
  const t = useT();
  return (
    <div className="artifact-empty">
      <Icon name="globe" size="lg" />
      <b>{t('browser.empty')}</b>
      <span>{t('browser.emptyHint')}</span>
    </div>
  );
}
