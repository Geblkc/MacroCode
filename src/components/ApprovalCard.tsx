import { useState } from 'react';
import { useT } from '../lib/i18n';
import type { ApprovalDetail } from '../lib/engine/approvalDetail';
import { approvalView } from '../lib/approvalView';
import { approvalDiffView } from '../lib/engine/approvalDiff';
import { Icon } from './icons';
import ApprovalDiff from './ApprovalDiff';

interface Props {
  /** Onay bekleyen araç çağrısı. */
  callName: string;
  /** L4: tam argüman görünürlüğü — özet + (gerekirse) tam gövde. */
  detail: ApprovalDetail;
  /** Uyarı metni (kod çalıştıran komutlar için). */
  warning?: string | null;
  /** Komut izin listesinde değil — çalıştırmak yalnızca onaya bağlı. */
  unlisted?: boolean;
  onApprove?: () => void;
  onReject?: () => void;
  /** "Her zaman çalıştır" kutusu işaretlendiğinde çağrılır. */
  onAlways?: () => void;
  always?: boolean;
  /** Enter/Esc kısayol ipuçlarını göster (M1: çoklu bekleyende gizlenir). */
  showKeys?: boolean;
  /**
   * B2 — onayı isteyen ajan etiketi (`lead` = koordinatör). Worker onayı
   * koordinatörün kutusuna yönlendirildiğinde kullanıcı kimin istediğini görür.
   */
  agentLabel?: string;
  /**
   * Komut kademesi bu çağrıyı engelliyor (doluysa gerekçe metnidir): kart
   * kilitli gösterilir, onayla da çalışmaz. Kullanıcı kademeyi gevşetmedikçe
   * onay kartı yanıltıcı olurdu — "onayladım ama çalışmadı".
   */
  lockedReason?: string | null;
}

export default function ApprovalCard({
  callName,
  detail,
  warning,
  unlisted = false,
  onApprove,
  onReject,
  onAlways,
  always = false,
  showKeys = true,
  agentLabel,
  lockedReason,
}: Props) {
  const t = useT();
  const [checked, setChecked] = useState(always);
  const [expanded, setExpanded] = useState(false);
  const locked = Boolean(lockedReason);

  // D3: görünüm kararları saf yardımcıda (test edilebilir), kart yalnız çizer.
  const { shownBody, togglable: bodyLong, large } = approvalView(detail, expanded);
  const diffView = detail.diff ? approvalDiffView(detail.diff, expanded) : null;
  const hasDiff = diffView !== null && detail.diff !== undefined && detail.diff.rows.length > 0;
  const isLong = diffView ? diffView.togglable : bodyLong;

  return (
    <div className={`approval${locked ? ' approval-locked' : ''}`}>
      <div className="approval-head">
        <span className="approval-head-icon" aria-hidden="true">
          <Icon name="alert-triangle" size="sm" />
        </span>
        {locked ? t('approval.locked') : t('approval.pending')}
        {/* B2: worker onayı koordinatör kutusuna yönlendirilir → kim istedi? */}
        {agentLabel ? <span className="approval-agent">{agentLabel}</span> : null}
      </div>

      <div className="approval-cmd">
        <span className="approval-tool">{callName}</span>
        {detail.summary ? ` · ${detail.summary}` : ''}
      </div>

      {hasDiff && diffView && detail.diff ? (
        <div className="approval-detail">
          <ApprovalDiff diff={detail.diff} rows={diffView.rows} />
          {diffView.hidden > 0 ? (
            <div className="approval-diff-more">
              {t('diffCard.more', { count: diffView.hidden })}
            </div>
          ) : null}
          {isLong ? (
            <button
              type="button"
              className="btn btn-sm approval-toggle"
              aria-expanded={expanded}
              onClick={() => setExpanded((v) => !v)}
            >
              {expanded ? t('approval.collapse') : t('approval.showAll')}
            </button>
          ) : null}
          <div className="approval-detail-meta">
            <span className="muted">{t('approval.charCount', { count: detail.bodyChars })}</span>
            {large ? (
              <span className="approval-large">
                {t('approval.largePayload', { count: detail.bodyChars })}
              </span>
            ) : null}
          </div>
        </div>
      ) : shownBody !== null ? (
        <div className="approval-detail">
          <pre className="approval-detail-body">{shownBody}</pre>
          {isLong ? (
            <button
              type="button"
              className="btn btn-sm approval-toggle"
              aria-expanded={expanded}
              onClick={() => setExpanded((v) => !v)}
            >
              {expanded ? t('approval.collapse') : t('approval.showAll')}
            </button>
          ) : null}
          <div className="approval-detail-meta">
            <span className="muted">{t('approval.charCount', { count: detail.bodyChars })}</span>
            {large ? (
              <span className="approval-large">
                {t('approval.largePayload', { count: detail.bodyChars })}
              </span>
            ) : null}
          </div>
        </div>
      ) : null}

      {unlisted ? (
        <div className="approval-warn approval-warn-danger">
          <Icon name="alert-triangle" size="sm" className="approval-warn-ico" />
          <span>{t('approval.unlistedCommand')}</span>
        </div>
      ) : null}

      {warning ? (
        <div className="approval-warn">
          <Icon name="alert-triangle" size="sm" className="approval-warn-ico" />
          <span>{warning}</span>
        </div>
      ) : null}

      {locked ? (
        <div className="approval-warn approval-warn-danger approval-lock">
          <Icon name="eye-off" size="sm" className="approval-warn-ico" />
          <span>{lockedReason}</span>
        </div>
      ) : null}

      <div className="approval-actions">
        {onAlways && !locked ? (
          <label className="chk">
            <input
              type="checkbox"
              checked={checked}
              onChange={(e) => setChecked(e.target.checked)}
            />
            {t('approval.alwaysRun')}
          </label>
        ) : (
          <span />
        )}
        <div className="approval-buttons">
          <button type="button" className="btn btn-ghost btn-sm" onClick={onReject}>
            {t('approval.reject')} {showKeys ? <span className="kbd">Esc</span> : null}
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={locked}
            title={locked ? t('approval.lockedHint') : undefined}
            onClick={() => {
              // "Her zaman çalıştır" allowlist'e ANCAK onay anında ve işaretliyse yazılır;
              // kutuyu işaretleyip reddetmek komutu kalıcı onaysız yapmaz.
              if (checked) onAlways?.();
              onApprove?.();
            }}
          >
            {t('approval.approve')} {showKeys ? <span className="kbd">Enter</span> : null}
          </button>
        </div>
      </div>
    </div>
  );
}
