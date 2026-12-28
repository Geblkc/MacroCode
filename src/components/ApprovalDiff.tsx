import { useT } from '../lib/i18n';
import type { ApprovalDiffResult } from '../lib/engine/approvalDiff';

interface Props {
  diff: ApprovalDiffResult;
  rows: ApprovalDiffResult['rows'];
}

/**
 * Onay kartındaki eklenen/silinen satır görünümü.
 * Renk tek başına anlam taşımaz: `+`/`−` işareti ve sol şerit de vardır.
 */
export default function ApprovalDiff({ diff, rows }: Props) {
  const t = useT();
  const signOf = (kind: string) => (kind === 'add' ? '+' : kind === 'del' ? '−' : ' ');

  return (
    <div className="approval-diff">
      <div className="approval-diff-head">
        <span className="approval-diff-stat">
          <i className="add">+{diff.added}</i>
          <i className="del">−{diff.deleted}</i>
        </span>
      </div>
      <div className="approval-diff-body" role="table" aria-label={t('diffCard.title')}>
        {rows.map((row, i) => (
          <div
            key={i}
            className={`approval-diff-line ${row.kind}`}
            role="row"
            data-sign={signOf(row.kind)}
          >
            <span className="approval-diff-no" aria-hidden="true">
              {row.oldNo ?? ''}
            </span>
            <span className="approval-diff-no" aria-hidden="true">
              {row.newNo ?? ''}
            </span>
            <span className="approval-diff-sign" aria-hidden="true">
              {signOf(row.kind)}
            </span>
            <span className="approval-diff-text">{row.text.length > 0 ? row.text : ' '}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
