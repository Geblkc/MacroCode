/**
 * D3 — `ApprovalCard` görünüm kararlarını saf yardımcıya çıkarır.
 *
 * Kart bu kararları JSX içinde inline hesaplıyordu; sonuç olarak "tam gövde
 * gösterilsin mi, kırpılsın mı, büyük yük uyarısı çıksın mı" mantığı **hiç
 * test edilmiyordu** (bileşen testi altyapısı yok). Karar saf fonksiyona
 * taşındı: aynı davranış, test edilebilir tek nokta.
 *
 * Kırpma yalnızca **gösterimi** etkiler; `body` her zaman tam metindir
 * (bkz. `approvalDetail.ts` sözleşmesi).
 */
import {
  APPROVAL_BODY_PREVIEW_CHARS,
  APPROVAL_LARGE_PAYLOAD_CHARS,
  type ApprovalDetail,
} from './engine/approvalDetail';

export interface ApprovalView {
  /** Kırpılmış/tam gösterilecek gövde; `null` = ek gövde yok. */
  shownBody: string | null;
  /** "Tümünü göster"/"Daralt" düğmesi görünür mü? */
  togglable: boolean;
  /** Büyük yük uyarısı gösterilsin mi? */
  large: boolean;
}

/**
 * @param detail onay detayı (tam gövde)
 * @param expanded kullanıcı "Tümünü göster"e bastı mı
 */
export function approvalView(detail: ApprovalDetail, expanded: boolean): ApprovalView {
  const body = detail.body && detail.body.length > 0 ? detail.body : null;
  if (body === null) return { shownBody: null, togglable: false, large: false };

  // exec gibi tek satırlık kritik komutlar `collapsible: false` gelir; asla
  // kırpılmaz (kullanıcı komutun tamamını onaylamadan önce görmeli).
  const togglable = detail.collapsible && body.length > APPROVAL_BODY_PREVIEW_CHARS;
  const shownBody =
    togglable && !expanded ? `${body.slice(0, APPROVAL_BODY_PREVIEW_CHARS)}…` : body;

  return {
    shownBody,
    togglable,
    large: detail.bodyChars > APPROVAL_LARGE_PAYLOAD_CHARS,
  };
}

/**
 * B2 — onay kartında gösterilecek ajan etiketi.
 *
 * `lead` (koordinatör) etiket üretmez: kullanıcı zaten koordinatörün kutusunda.
 * Yalnızca worker onayları etiketlenir ki kullanıcı "kim istedi" görebilsin.
 */
export function approvalAgentLabel(agentId: string | undefined | null): string | undefined {
  if (!agentId) return undefined;
  const trimmed = agentId.trim();
  if (!trimmed || trimmed === 'lead') return undefined;
  return trimmed;
}
