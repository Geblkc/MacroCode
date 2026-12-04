import { useT } from '../../lib/i18n';
import type { TranslationKey } from '../../lib/i18n';
import { agentToolLabelKey } from '../../lib/agentActivity';
import { formatClock } from '../../lib/agentManager';
import { copyText } from '../../lib/clipboard';
import { showToast } from '../../lib/toast';
import type { ChangedFile, ChangedFileStatus } from '../../lib/sessionInsights';
import { Icon } from '../icons';

interface Props {
  files: ChangedFile[];
}

const STATUS_KEY: Record<ChangedFileStatus, TranslationKey> = {
  ok: 'context.fileStatus.ok',
  err: 'context.fileStatus.err',
  pending: 'context.fileStatus.pending',
  proposed: 'context.fileStatus.proposed',
};

/** Agent'ın değiştirdiği dosyalar — yol tıklanınca panoya kopyalanır. */
export default function FilesSection({ files }: Props) {
  const t = useT();

  const copyPath = (path: string) => {
    void copyText(path).then((ok) => {
      showToast(ok ? t('common.copied') : t('common.copyFailed'), ok ? 'ok' : 'err');
    });
  };

  return (
    <section className="ctx-section ctx-files-section">
      <div className="ctx-section-head">
        <Icon name="file-code" size="sm" />
        <span>{t('context.files')}</span>
        {files.length > 0 ? <span className="ctx-section-meta">{files.length}</span> : null}
      </div>

      {files.length === 0 ? (
        <p className="ctx-hint">{t('context.noFiles')}</p>
      ) : (
        <ul className="ctx-files">
          {files.map((file) => {
            const toolKey = agentToolLabelKey(file.tool);
            return (
              <li key={file.path} className={`ctx-file status-${file.status}`}>
                <Icon
                  name={file.status === 'err' ? 'alert-triangle' : 'file-code'}
                  size="sm"
                  className="ctx-file-icon"
                />
                <div className="ctx-file-main">
                  <button
                    type="button"
                    className="ctx-file-path"
                    title={t('context.copyPath')}
                    onClick={() => copyPath(file.path)}
                  >
                    {file.path}
                  </button>
                  <span className="ctx-file-meta">
                    {toolKey ? t(toolKey) : file.tool}
                    {file.count > 1 ? ` · ${t('context.times', { times: file.count })}` : ''}
                  </span>
                </div>
                <span className={`ctx-file-status ${file.status}`}>
                  {t(STATUS_KEY[file.status])}
                </span>
                <time className="ctx-file-time">{formatClock(file.ts)}</time>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
