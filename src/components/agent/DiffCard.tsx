import { memo } from 'react';
import { useT } from '../../lib/i18n';
import type { DiffPreview } from '../../lib/turns';
import { Icon } from '../icons';

interface Props {
  preview: DiffPreview;
  /** "İncele" → sağ dock'ta Changes sekmesi. */
  onInspect?: () => void;
}

/**
 * Diff kartı — `design/UI.html` `.diff-card`.
 *
 * Girdi **gerçek** `propose_patch` / `edit_file` önizlemesinden ayrıştırılmış
 * `DiffPreview`'dır (`lib/turns.parsePatchPreview`). Satırlar uydurulmaz.
 */
function DiffCard({ preview, onInspect }: Props) {
  const t = useT();
  return (
    <div className="diff-card">
      <div className="diff-head">
        <div className="diff-file">
          <Icon name="file-code" size="sm" />
          <span className="mono" title={preview.path}>
            {preview.path}
          </span>
          <span className="diff-stat" aria-label={`+${preview.add} −${preview.del}`}>
            <i className="add">+{preview.add}</i>
            <i className="del">−{preview.del}</i>
          </span>
        </div>
        {onInspect ? (
          <button
            type="button"
            className="mini-icon"
            title={t('diffCard.inspect')}
            aria-label={t('diffCard.inspect')}
            onClick={onInspect}
          >
            <Icon name="panel" size="sm" />
          </button>
        ) : null}
      </div>
      <div className="diff-body" role="table" aria-label={t('diffCard.title')}>
        {preview.rows.map((row, i) => (
          <div className={`diff-line ${row.sign}`} key={i} role="row">
            <span className="ln" aria-hidden="true">
              {row.line ?? ''}
            </span>
            <span className="sign" aria-hidden="true">
              {row.sign === 'add' ? '+' : row.sign === 'del' ? '−' : ' '}
            </span>
            <span className="diff-text">{row.text}</span>
          </div>
        ))}
      </div>
      {preview.hidden > 0 ? (
        <div className="diff-more">{t('diffCard.more', { count: preview.hidden })}</div>
      ) : null}
    </div>
  );
}

export default memo(DiffCard);
