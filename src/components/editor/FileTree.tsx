import { useState, type FormEvent } from 'react';
import { useT } from '../../lib/i18n';
import type { DirEntry } from '../../lib/runtime/types';
import { childPath } from '../../lib/codeEditor';
import { Icon } from '../icons';

interface Props {
  rootLabel: string;
  /** Dizin yolu ('' = kök) → sıralanmış girdiler. */
  entries: Record<string, DirEntry[]>;
  expanded: ReadonlySet<string>;
  loadingDirs: ReadonlySet<string>;
  activePath: string | null;
  error: string | null;
  onToggleDir: (path: string) => void;
  onOpenFile: (path: string) => void;
  onRefresh: () => void;
  onCreateFile: (path: string) => void;
}

/**
 * Kod editörünün dosya ağacı — tembel yüklenen dizinler, klavye erişilebilir
 * düğmeler ve satır içi yeni dosya oluşturma.
 */
export default function FileTree({
  rootLabel,
  entries,
  expanded,
  loadingDirs,
  activePath,
  error,
  onToggleDir,
  onOpenFile,
  onRefresh,
  onCreateFile,
}: Props) {
  const t = useT();
  const [creating, setCreating] = useState(false);
  const [newPath, setNewPath] = useState('');

  const submitNewFile = (e: FormEvent) => {
    e.preventDefault();
    const path = newPath.trim();
    if (!path) return;
    onCreateFile(path);
    setNewPath('');
    setCreating(false);
  };

  const renderDir = (dirPath: string, depth: number) => {
    const list = entries[dirPath];
    if (!list) {
      return loadingDirs.has(dirPath) ? (
        <div className="ce-tree-note" style={{ paddingLeft: `${12 + depth * 14}px` }}>
          <i className="spin" aria-hidden="true" /> {t('editor.loading')}
        </div>
      ) : null;
    }
    if (list.length === 0 && dirPath !== '') {
      return (
        <div className="ce-tree-note" style={{ paddingLeft: `${12 + depth * 14}px` }}>
          {t('editor.emptyFolder')}
        </div>
      );
    }
    return list.map((entry) => {
      const path = childPath(dirPath, entry.name);
      const isOpen = entry.is_dir && expanded.has(path);
      const pad = { paddingLeft: `${8 + depth * 14}px` };
      if (entry.is_dir) {
        const loading = loadingDirs.has(path);
        return (
          <div key={path} className="ce-tree-branch">
            <button
              type="button"
              className={`ce-tree-row dir${isOpen ? ' open' : ''}`}
              style={pad}
              aria-expanded={isOpen}
              onClick={() => onToggleDir(path)}
            >
              <Icon name={isOpen ? 'chevron-down' : 'chevron-right'} size="sm" aria-hidden="true" />
              <Icon name="folder" size="sm" className="ce-tree-ico" aria-hidden="true" />
              <span className="ce-tree-name">{entry.name}</span>
              {loading ? <i className="spin ce-tree-spin" aria-hidden="true" /> : null}
            </button>
            {isOpen ? renderDir(path, depth + 1) : null}
          </div>
        );
      }
      return (
        <button
          key={path}
          type="button"
          className={`ce-tree-row file${activePath === path ? ' active' : ''}`}
          style={pad}
          aria-current={activePath === path ? 'true' : undefined}
          onClick={() => onOpenFile(path)}
        >
          <Icon name="file-code" size="sm" className="ce-tree-ico" aria-hidden="true" />
          <span className="ce-tree-name">{entry.name}</span>
        </button>
      );
    });
  };

  return (
    <aside className="ce-sidebar" aria-label={t('editor.explorer')}>
      <div className="ce-side-head">
        <span className="ce-root" title={rootLabel}>
          <Icon name="folder" size="sm" aria-hidden="true" />
          <span className="ce-root-name">{rootLabel}</span>
        </span>
        <span className="ce-side-actions">
          <button
            type="button"
            className="icon-btn"
            aria-label={t('editor.newFile')}
            title={t('editor.newFile')}
            onClick={() => setCreating((v) => !v)}
          >
            <Icon name="plus" size="sm" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label={t('editor.refresh')}
            title={t('editor.refresh')}
            onClick={onRefresh}
          >
            <Icon name="refresh" size="sm" aria-hidden="true" />
          </button>
        </span>
      </div>
      {creating ? (
        <form className="ce-new-file" onSubmit={submitNewFile}>
          <input
            className="input ce-new-input"
            autoFocus
            value={newPath}
            placeholder={t('editor.newFilePlaceholder')}
            aria-label={t('editor.newFilePlaceholder')}
            onChange={(e) => setNewPath(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setCreating(false);
                setNewPath('');
              }
            }}
          />
          <button type="submit" className="btn btn-primary btn-sm" disabled={!newPath.trim()}>
            {t('editor.create')}
          </button>
        </form>
      ) : null}
      {error ? (
        <div className="ce-error" role="alert">
          <Icon name="alert-triangle" size="sm" aria-hidden="true" />
          <span>{error}</span>
        </div>
      ) : null}
      <div className="ce-tree" role="tree" aria-label={t('editor.treeAria')}>
        {entries[''] === undefined && !loadingDirs.has('') ? null : renderDir('', 0)}
        {entries[''] && entries[''].length === 0 ? (
          <div className="ce-tree-note">{t('editor.emptyFolder')}</div>
        ) : null}
      </div>
    </aside>
  );
}
