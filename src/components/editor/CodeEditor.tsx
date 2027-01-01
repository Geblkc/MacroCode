import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent, KeyboardEvent, UIEvent } from 'react';
import { t as tGlobal, useT } from '../../lib/i18n';
import { useWorkspaceStore } from '../../store/workspace';
import { tryGetToolRuntime } from '../../lib/runtime';
import type { DirEntry } from '../../lib/runtime/types';
import { highlight } from '../../lib/highlight';
import {
  errorText,
  filterTreeEntries,
  insertAtSelection,
  languageOfPath,
  lineColAt,
  sortDirEntries,
} from '../../lib/codeEditor';
import ConfirmDialog from '../ConfirmDialog';
import FileTree from './FileTree';
import { Icon } from '../icons';

interface Tab {
  path: string;
  name: string;
  content: string;
  savedContent: string;
  loading: boolean;
  error: string | null;
}

interface Notice {
  kind: 'ok' | 'err';
  text: string;
}

/**
 * Kod editörü — sol tarafta tembel yüklenen dosya ağacı, sağda sekmeli
 * düzenleyici. Dosyalar workspace jail'i üzerinden (`listDir` / `readFileFull`
 * / `applyPatch` / `writeFile`) okunur ve kaydedilir; yeni bağımlılık yoktur.
 */
export default function CodeEditor() {
  const t = useT();
  const root = useWorkspaceStore((s) => s.root);
  const rootLabel = useWorkspaceStore((s) => s.label);
  const [available] = useState(() => Boolean(tryGetToolRuntime()));

  const [entries, setEntries] = useState<Record<string, DirEntry[]>>({});
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [loadingDirs, setLoadingDirs] = useState<Set<string>>(new Set());
  const [treeError, setTreeError] = useState<string | null>(null);

  const [tabs, setTabs] = useState<Tab[]>([]);
  const [activePath, setActivePath] = useState<string | null>(null);
  const [pendingClose, setPendingClose] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [cursor, setCursor] = useState({ line: 1, column: 1 });

  const taRef = useRef<HTMLTextAreaElement>(null);
  const preRef = useRef<HTMLPreElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);
  const versionRef = useRef(0);

  const loadDir = useCallback(
    async (dirPath: string, version: number) => {
      const rt = tryGetToolRuntime();
      if (!rt || !root) return;
      setLoadingDirs((prev) => new Set(prev).add(dirPath));
      try {
        const raw = await rt.listDir(root, dirPath);
        if (version !== versionRef.current) return;
        const list = sortDirEntries(filterTreeEntries(raw));
        setEntries((prev) => ({ ...prev, [dirPath]: list }));
      } catch (e) {
        if (version === versionRef.current) {
          setTreeError(tGlobal('editor.treeLoadFailed', { message: errorText(e) }));
        }
      } finally {
        if (version === versionRef.current) {
          setLoadingDirs((prev) => {
            const next = new Set(prev);
            next.delete(dirPath);
            return next;
          });
        }
      }
    },
    [root],
  );

  // Kök değişince ağaç/sekmeler sıfırlanır, yeni kökün ilk dizini yüklenir.
  useEffect(() => {
    versionRef.current += 1;
    const version = versionRef.current;
    setEntries({});
    setExpanded(new Set());
    setLoadingDirs(new Set());
    setTreeError(null);
    setTabs([]);
    setActivePath(null);
    setPendingClose(null);
    setNotice(null);
    setSaving(false);
    setCursor({ line: 1, column: 1 });
    if (!root || !available) return;
    void loadDir('', version);
  }, [root, available, loadDir]);

  const refreshTree = useCallback(async () => {
    if (!root) return;
    const version = versionRef.current;
    const paths = ['', ...Array.from(expanded)];
    setTreeError(null);
    setEntries({});
    await Promise.all(paths.map((p) => loadDir(p, version)));
  }, [root, expanded, loadDir]);

  const toggleDir = useCallback(
    (path: string) => {
      setExpanded((prev) => {
        const next = new Set(prev);
        if (next.has(path)) {
          next.delete(path);
        } else {
          next.add(path);
          if (!entries[path] && !loadingDirs.has(path)) {
            void loadDir(path, versionRef.current);
          }
        }
        return next;
      });
    },
    [entries, loadingDirs, loadDir],
  );

  const openFile = useCallback(
    async (path: string) => {
      const rt = tryGetToolRuntime();
      if (!rt || !root) return;
      setActivePath(path);
      setNotice(null);
      setPendingClose(null);
      if (tabs.some((tb) => tb.path === path)) return;
      const name = path.split('/').pop() || path;
      const version = versionRef.current;
      setTabs((prev) => [
        ...prev,
        { path, name, content: '', savedContent: '', loading: true, error: null },
      ]);
      setCursor({ line: 1, column: 1 });
      try {
        const content = await rt.readFileFull(root, path);
        if (version !== versionRef.current) return;
        setTabs((prev) =>
          prev.map((tb) =>
            tb.path === path ? { ...tb, content, savedContent: content, loading: false } : tb,
          ),
        );
      } catch (e) {
        if (version !== versionRef.current) return;
        const message = errorText(e);
        setTabs((prev) =>
          prev.map((tb) =>
            tb.path === path
              ? { ...tb, loading: false, error: tGlobal('editor.fileLoadFailed', { message }) }
              : tb,
          ),
        );
      }
    },
    [root, tabs],
  );

  const closeTabNow = useCallback(
    (path: string) => {
      const idx = tabs.findIndex((tb) => tb.path === path);
      if (idx < 0) return;
      const next = tabs.filter((tb) => tb.path !== path);
      setTabs(next);
      if (activePath === path) {
        const neighbor = next[Math.min(idx, next.length - 1)];
        setActivePath(neighbor ? neighbor.path : null);
      }
      setNotice(null);
    },
    [tabs, activePath],
  );

  const isDirty = useCallback(
    (tb: Tab) => !tb.loading && !tb.error && tb.content !== tb.savedContent,
    [],
  );

  const requestCloseTab = useCallback(
    (path: string) => {
      const tb = tabs.find((x) => x.path === path);
      if (!tb) return;
      if (isDirty(tb)) {
        setPendingClose(path);
      } else {
        closeTabNow(path);
      }
    },
    [tabs, isDirty, closeTabNow],
  );

  const updateContent = useCallback(
    (value: string) => {
      if (!activePath) return;
      setTabs((prev) =>
        prev.map((tb) => (tb.path === activePath ? { ...tb, content: value } : tb)),
      );
      setNotice(null);
    },
    [activePath],
  );

  const saveActive = useCallback(async () => {
    const tab = tabs.find((tb) => tb.path === activePath);
    const rt = tryGetToolRuntime();
    if (!tab || !rt || !root || tab.loading || tab.error || saving) return;
    if (tab.content === tab.savedContent) return;
    const snapshot = tab.content;
    setSaving(true);
    setNotice(null);
    try {
      await rt.applyPatch(root, tab.path, snapshot);
      setTabs((prev) =>
        prev.map((tb) => (tb.path === tab.path ? { ...tb, savedContent: snapshot } : tb)),
      );
      setNotice({ kind: 'ok', text: tGlobal('editor.saved') });
    } catch (e) {
      setNotice({
        kind: 'err',
        text: tGlobal('editor.saveFailed', { message: errorText(e) }),
      });
    } finally {
      setSaving(false);
    }
  }, [tabs, activePath, root, saving]);

  const createFile = useCallback(
    async (rawPath: string) => {
      const rt = tryGetToolRuntime();
      if (!rt || !root) return;
      const path = rawPath.trim().replace(/\\/g, '/').replace(/^\/+/, '');
      if (!path) return;
      setTreeError(null);
      try {
        await rt.writeFile(root, path, '');
        await refreshTree();
        await openFile(path);
      } catch (e) {
        setTreeError(tGlobal('editor.fileCreateFailed', { message: errorText(e) }));
      }
    },
    [root, refreshTree, openFile],
  );

  const activeTab = tabs.find((tb) => tb.path === activePath) ?? null;
  const lang = activeTab ? languageOfPath(activeTab.path) : 'text';
  const activeContent = activeTab?.content ?? '';
  const highlighted = useMemo(() => highlight(activeContent, lang), [activeContent, lang]);
  const activeReady = Boolean(activeTab && !activeTab.loading && !activeTab.error);
  const dirty = activeTab ? isDirty(activeTab) : false;
  const pendingTab = pendingClose ? tabs.find((tb) => tb.path === pendingClose) : undefined;

  useEffect(() => {
    if (activeReady) taRef.current?.focus();
  }, [activePath, activeReady]);

  const syncCursor = (el: HTMLTextAreaElement) => {
    setCursor(lineColAt(el.value, el.selectionStart));
  };

  const handleChange = (e: ChangeEvent<HTMLTextAreaElement>) => {
    updateContent(e.target.value);
    syncCursor(e.target);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      void saveActive();
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      const ta = e.currentTarget;
      const res = insertAtSelection(
        ta.value,
        ta.selectionStart,
        ta.selectionEnd,
        e.shiftKey ? '' : '  ',
      );
      if (e.shiftKey) {
        // Shift+Tab: satır başındaki iki boşluğa kadar geri çek.
        const lineStart = ta.value.lastIndexOf('\n', Math.max(0, ta.selectionStart - 1)) + 1;
        const prefix = ta.value.slice(lineStart, lineStart + 2);
        const remove = prefix.length - prefix.trimStart().length;
        if (remove > 0) {
          const nextText = ta.value.slice(0, lineStart) + ta.value.slice(lineStart + remove);
          updateContent(nextText);
          const caret = Math.max(lineStart, ta.selectionStart - remove);
          requestAnimationFrame(() => {
            const el = taRef.current;
            if (!el) return;
            el.selectionStart = el.selectionEnd = caret;
            setCursor(lineColAt(nextText, caret));
          });
        }
        return;
      }
      updateContent(res.text);
      requestAnimationFrame(() => {
        const el = taRef.current;
        if (!el) return;
        el.selectionStart = el.selectionEnd = res.caret;
        setCursor(lineColAt(res.text, res.caret));
      });
    }
  };

  const handleScroll = (e: UIEvent<HTMLTextAreaElement>) => {
    const { scrollTop, scrollLeft } = e.currentTarget;
    if (preRef.current) {
      preRef.current.scrollTop = scrollTop;
      preRef.current.scrollLeft = scrollLeft;
    }
    if (gutterRef.current) gutterRef.current.scrollTop = scrollTop;
  };

  const showTree = available && Boolean(root);

  return (
    <div className="code-editor">
      {showTree ? (
        <FileTree
          rootLabel={rootLabel || root}
          entries={entries}
          expanded={expanded}
          loadingDirs={loadingDirs}
          activePath={activePath}
          error={treeError}
          onToggleDir={toggleDir}
          onOpenFile={(path) => void openFile(path)}
          onRefresh={() => void refreshTree()}
          onCreateFile={(path) => void createFile(path)}
        />
      ) : null}

      <section className="ce-main">
        {tabs.length > 0 ? (
          <>
            <div className="ce-tabs" role="tablist" aria-label={t('editor.tabsAria')}>
              {tabs.map((tb) => {
                const tabDirty = isDirty(tb);
                const selected = tb.path === activePath;
                return (
                  <div key={tb.path} className={`ce-tab${selected ? ' active' : ''}`}>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      className="ce-tab-label"
                      title={tb.path}
                      onClick={() => {
                        setActivePath(tb.path);
                        setNotice(null);
                      }}
                    >
                      <Icon name="file-code" size="sm" aria-hidden="true" />
                      <span className="ce-tab-name">{tb.name}</span>
                      {tabDirty ? <i className="ce-dirty-dot" aria-hidden="true" /> : null}
                    </button>
                    <button
                      type="button"
                      className="ce-tab-close"
                      aria-label={`${t('editor.closeTab')} — ${tb.name}`}
                      title={t('editor.closeTab')}
                      onClick={() => requestCloseTab(tb.path)}
                    >
                      <Icon name="x" size="sm" aria-hidden="true" />
                    </button>
                  </div>
                );
              })}
            </div>

            <div className="ce-toolbar">
              <span className="ce-path" title={activeTab?.path ?? ''}>
                {activeTab?.path ?? ''}
              </span>
              <span className={`ce-lang${dirty ? ' dirty' : ''}`}>
                {dirty ? t('editor.unsaved') : t('editor.savedState')}
              </span>
              <button
                type="button"
                className="btn btn-primary btn-sm ce-save"
                disabled={!dirty || saving || !activeReady}
                onClick={() => void saveActive()}
              >
                <Icon name="check" size="sm" aria-hidden="true" />
                {saving ? t('editor.saving') : t('common.save')}
              </button>
            </div>

            <div className="ce-body">
              {!activeTab ? (
                <EditorEmpty
                  icon="file-code"
                  title={t('editor.empty')}
                  hint={t('editor.emptyHint')}
                />
              ) : activeTab.loading ? (
                <div className="ce-empty">
                  <i className="spin" aria-hidden="true" />
                  <span>{t('editor.loading')}</span>
                </div>
              ) : activeTab.error ? (
                <div className="ce-empty" role="alert">
                  <Icon name="alert-triangle" size="lg" aria-hidden="true" />
                  <span>{activeTab.error}</span>
                </div>
              ) : (
                <div className="ce-code">
                  <div className="ce-gutter" ref={gutterRef} aria-hidden="true">
                    <div className="ce-gutter-inner">
                      {highlighted.map((_, i) => (
                        <span key={i}>{i + 1}</span>
                      ))}
                    </div>
                  </div>
                  <div className="ce-edit">
                    <pre className="ce-highlight" ref={preRef} aria-hidden="true">
                      <code>
                        {highlighted.map((tokens, i) => (
                          <span className="ce-hl-line" key={i}>
                            {tokens.map((tok, j) =>
                              tok.cls ? (
                                <span key={j} className={tok.cls}>
                                  {tok.text}
                                </span>
                              ) : (
                                <span key={j}>{tok.text}</span>
                              ),
                            )}
                          </span>
                        ))}
                      </code>
                    </pre>
                    <textarea
                      ref={taRef}
                      className="ce-input"
                      value={activeContent}
                      spellCheck={false}
                      autoCapitalize="off"
                      autoCorrect="off"
                      wrap="off"
                      aria-label={t('editor.inputAria', { path: activeTab.path })}
                      onChange={handleChange}
                      onKeyDown={handleKeyDown}
                      onScroll={handleScroll}
                      onSelect={(e) => syncCursor(e.currentTarget)}
                    />
                  </div>
                </div>
              )}
            </div>

            <footer className="ce-status">
              <span>{t('editor.lineCol', { line: cursor.line, column: cursor.column })}</span>
              <span className="ce-status-lang">{lang}</span>
              {notice ? (
                <span
                  className={`ce-notice ${notice.kind}`}
                  role={notice.kind === 'err' ? 'alert' : 'status'}
                >
                  {notice.kind === 'err' ? (
                    <Icon name="alert-triangle" size="sm" aria-hidden="true" />
                  ) : (
                    <Icon name="check" size="sm" aria-hidden="true" />
                  )}
                  {notice.text}
                </span>
              ) : saving ? (
                <span className="ce-notice">
                  <i className="spin" aria-hidden="true" /> {t('editor.saving')}
                </span>
              ) : null}
            </footer>
          </>
        ) : !available ? (
          <EditorEmpty
            icon="file-code"
            title={t('editor.unavailable')}
            hint={t('editor.unavailableHint')}
          />
        ) : !root ? (
          <EditorEmpty
            icon="folder"
            title={t('editor.noWorkspace')}
            hint={t('editor.noWorkspaceHint')}
          />
        ) : (
          <EditorEmpty icon="file-code" title={t('editor.empty')} hint={t('editor.emptyHint')} />
        )}
      </section>

      <ConfirmDialog
        open={pendingClose !== null}
        title={t('editor.unsavedTitle')}
        message={t('editor.unsavedMessage', { path: pendingTab?.path ?? pendingClose ?? '' })}
        confirmLabel={t('editor.closeWithoutSaving')}
        cancelLabel={t('common.cancel')}
        danger
        initialFocus="cancel"
        onConfirm={() => {
          if (pendingClose) closeTabNow(pendingClose);
          setPendingClose(null);
        }}
        onCancel={() => setPendingClose(null)}
      />
    </div>
  );
}

function EditorEmpty({
  icon,
  title,
  hint,
}: {
  icon: 'file-code' | 'folder';
  title: string;
  hint: string;
}) {
  return (
    <div className="ce-empty">
      <Icon name={icon} size="lg" aria-hidden="true" />
      <b>{title}</b>
      <span>{hint}</span>
    </div>
  );
}
